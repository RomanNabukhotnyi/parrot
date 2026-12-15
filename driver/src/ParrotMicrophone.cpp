// "Parrot Microphone": a loopback Core Audio device.
//
// Parrot plays sounds (and the user's real mic) into the device's output side;
// call apps select the device as their microphone and read the same audio back
// from its input side.
//
// The device only exists while Parrot runs: Parrot sets the plug-in's "owner"
// property to its process ID, and the device disappears as soon as that process
// exits, even if it crashes.

#include "LoopbackBuffer.hpp"

#include <aspl/Driver.hpp>

#include <CoreAudio/AudioServerPlugIn.h>

#include <dispatch/dispatch.h>

#include <cerrno>
#include <cmath>
#include <mutex>
#include <signal.h>

namespace {

constexpr UInt32 kSampleRate = 48000;
constexpr UInt32 kChannels = 2;
constexpr UInt32 kBytesPerFrame = sizeof(Float32) * kChannels;
// ~1.4 s at 48 kHz: far more than any I/O buffer plus latency.
constexpr UInt32 kRingFrames = 65536;

AudioStreamBasicDescription FloatFormat()
{
    AudioStreamBasicDescription format = {};
    format.mSampleRate = kSampleRate;
    format.mFormatID = kAudioFormatLinearPCM;
    format.mFormatFlags =
        kAudioFormatFlagIsFloat | kAudioFormatFlagsNativeEndian | kAudioFormatFlagIsPacked;
    format.mBitsPerChannel = 32;
    format.mChannelsPerFrame = kChannels;
    format.mBytesPerFrame = kBytesPerFrame;
    format.mFramesPerPacket = 1;
    format.mBytesPerPacket = kBytesPerFrame;
    return format;
}

class LoopbackHandler : public aspl::IORequestHandler
{
public:
    void OnWriteMixedOutput(const std::shared_ptr<aspl::Stream>& stream,
        Float64 zeroTimestamp,
        Float64 timestamp,
        const void* bytes,
        UInt32 bytesCount) override
    {
        buffer_.Write(std::llround(timestamp), bytes, bytesCount / kBytesPerFrame);
    }

    void OnReadClientInput(const std::shared_ptr<aspl::Client>& client,
        const std::shared_ptr<aspl::Stream>& stream,
        Float64 zeroTimestamp,
        Float64 timestamp,
        void* bytes,
        UInt32 bytesCount) override
    {
        buffer_.Read(std::llround(timestamp), bytes, bytesCount / kBytesPerFrame);
    }

private:
    LoopbackBuffer buffer_ { kRingFrames, kBytesPerFrame };
};

// Can be the default *input* (that's the point), but never the default *output*:
// otherwise macOS may route all sound into it when the real speakers or headphones
// briefly disconnect (e.g. AirPods switching to headset mode), and the user hears nothing.
class ParrotDevice : public aspl::Device
{
public:
    using aspl::Device::Device;

    OSStatus GetPropertyData(AudioObjectID objectID,
        pid_t clientPID,
        const AudioObjectPropertyAddress* address,
        UInt32 qualifierDataSize,
        const void* qualifierData,
        UInt32 inDataSize,
        UInt32* outDataSize,
        void* outData) const override
    {
        if (address && address->mScope == kAudioObjectPropertyScopeOutput &&
            (address->mSelector == kAudioDevicePropertyDeviceCanBeDefaultDevice ||
                address->mSelector == kAudioDevicePropertyDeviceCanBeDefaultSystemDevice)) {
            if (inDataSize < sizeof(UInt32)) {
                return kAudioHardwareBadPropertySizeError;
            }
            *static_cast<UInt32*>(outData) = 0;
            *outDataSize = sizeof(UInt32);
            return kAudioHardwareNoError;
        }
        return aspl::Device::GetPropertyData(objectID, clientPID, address, qualifierDataSize,
            qualifierData, inDataSize, outDataSize, outData);
    }
};

// Custom property on the plug-in object: PID of the Parrot app (CFNumber), 0 = no owner.
// Must match driver/tools/parrot-audio.c.
constexpr AudioObjectPropertySelector kOwnerPidProperty = 'ownr';

// Shows the device while its owner process is alive.
class DeviceOwner
{
public:
    DeviceOwner(std::shared_ptr<aspl::Plugin> plugin, std::shared_ptr<aspl::Device> device)
        : plugin_(std::move(plugin))
        , device_(std::move(device))
        , queue_(dispatch_queue_create("com.nabukhotnyi.parrot.owner", DISPATCH_QUEUE_SERIAL))
    {
    }

    CFPropertyListRef Get()
    {
        std::lock_guard lock(mutex_);
        SInt32 pid = pid_;
        return CFNumberCreate(nullptr, kCFNumberSInt32Type, &pid);
    }

    void Set(CFPropertyListRef value)
    {
        SInt32 pid = 0;
        if (value && CFGetTypeID(value) == CFNumberGetTypeID()) {
            CFNumberGetValue(static_cast<CFNumberRef>(value), kCFNumberSInt32Type, &pid);
        }
        std::lock_guard lock(mutex_);
        Watch(pid > 0 ? pid : 0);
    }

private:
    // Requires mutex_.
    void Watch(pid_t pid)
    {
        if (source_) {
            dispatch_source_cancel(source_);
            dispatch_release(source_);
            source_ = nullptr;
        }
        // kill(pid, 0) only checks existence; EPERM still means "alive".
        if (pid > 0 && kill(pid, 0) != 0 && errno == ESRCH) {
            pid = 0;
        }
        pid_ = pid;

        if (pid == 0) {
            if (plugin_->HasDevice(device_)) plugin_->RemoveDevice(device_);
            return;
        }

        source_ = dispatch_source_create(
            DISPATCH_SOURCE_TYPE_PROC, static_cast<uintptr_t>(pid), DISPATCH_PROC_EXIT, queue_);
        if (source_) {
            dispatch_source_set_event_handler(source_, ^{
                std::lock_guard lock(mutex_);
                if (pid_ == pid) Watch(0);
            });
            dispatch_resume(source_);
        }
        if (!plugin_->HasDevice(device_)) plugin_->AddDevice(device_);
    }

    const std::shared_ptr<aspl::Plugin> plugin_;
    const std::shared_ptr<aspl::Device> device_;
    const dispatch_queue_t queue_;
    std::mutex mutex_;
    dispatch_source_t source_ = nullptr;
    pid_t pid_ = 0;
};

std::shared_ptr<aspl::Driver> CreateDriver()
{
    auto context = std::make_shared<aspl::Context>();

    aspl::DeviceParameters deviceParams;
    deviceParams.Name = "Parrot Microphone";
    deviceParams.Manufacturer = "Parrot";
    deviceParams.DeviceUID = "com.nabukhotnyi.parrot.microphone";
    deviceParams.ModelUID = "com.nabukhotnyi.parrot.microphone.model";
    deviceParams.SampleRate = kSampleRate;
    deviceParams.ChannelCount = kChannels;
    // Never pick this device for alerts and system sounds (see also ParrotDevice).
    deviceParams.CanBeDefaultForSystemSounds = false;

    auto device = std::make_shared<ParrotDevice>(context, deviceParams);

    for (auto direction : { aspl::Direction::Output, aspl::Direction::Input }) {
        aspl::StreamParameters streamParams;
        streamParams.Direction = direction;
        streamParams.Format = FloatFormat();
        device->AddStreamWithControlsAsync(streamParams);
    }

    device->SetIOHandler(std::make_shared<LoopbackHandler>());

    auto plugin = std::make_shared<aspl::Plugin>(context);

    // The device is added only once Parrot claims it (see DeviceOwner).
    static auto owner = std::make_shared<DeviceOwner>(plugin, device);
    plugin->RegisterCustomProperty(kOwnerPidProperty,
        std::function<CFPropertyListRef()>([] { return owner->Get(); }),
        std::function<void(CFPropertyListRef)>([](CFPropertyListRef v) { owner->Set(v); }));

    return std::make_shared<aspl::Driver>(context, plugin);
}

} // namespace

extern "C" __attribute__((visibility("default"))) void* ParrotMicrophoneEntryPoint(
    CFAllocatorRef allocator,
    CFUUIDRef typeUUID)
{
    if (!CFEqual(typeUUID, kAudioServerPlugInTypeUUID)) {
        return nullptr;
    }
    static std::shared_ptr<aspl::Driver> driver = CreateDriver();
    return driver->GetReference();
}
