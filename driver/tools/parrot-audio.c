// parrot-audio: tiny helper used by the Parrot app to read and change the
// system default input device (Node has no API for this).
//
//   parrot-audio get-default-input        -> {"uid":"...","name":"..."} or null
//   parrot-audio list-inputs              -> [{"uid":"...","name":"..."}, ...]
//   parrot-audio set-default-input <uid>  -> exit 0 on success
//   parrot-audio set-owner <pid>          -> show Parrot Microphone while <pid> runs (0 = hide)
//   parrot-audio avoid-default-output     -> if sound goes to Parrot Microphone, move it to real speakers
#include <CoreAudio/CoreAudio.h>
#include <CoreFoundation/CoreFoundation.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static AudioObjectPropertyAddress Address(AudioObjectPropertySelector selector,
    AudioObjectPropertyScope scope)
{
    AudioObjectPropertyAddress address = { selector, scope, 0 /* main element */ };
    return address;
}

static CFStringRef CopyStringProperty(AudioObjectID object, AudioObjectPropertySelector selector)
{
    AudioObjectPropertyAddress address = Address(selector, kAudioObjectPropertyScopeGlobal);
    CFStringRef value = NULL;
    UInt32 size = sizeof(value);
    if (AudioObjectGetPropertyData(object, &address, 0, NULL, &size, &value) != noErr) {
        return NULL;
    }
    return value;
}

static bool HasInput(AudioObjectID device)
{
    AudioObjectPropertyAddress address =
        Address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeInput);
    UInt32 size = 0;
    return AudioObjectGetPropertyDataSize(device, &address, 0, NULL, &size) == noErr && size > 0;
}

static void PrintJsonString(CFStringRef string)
{
    char buffer[1024] = "";
    if (string) {
        CFStringGetCString(string, buffer, sizeof(buffer), kCFStringEncodingUTF8);
    }
    putchar('"');
    for (const unsigned char* p = (const unsigned char*)buffer; *p; p++) {
        if (*p == '"' || *p == '\\') {
            printf("\\%c", *p);
        } else if (*p < 0x20) {
            printf("\\u%04x", *p);
        } else {
            putchar(*p);
        }
    }
    putchar('"');
}

static void PrintDevice(AudioObjectID device)
{
    CFStringRef uid = CopyStringProperty(device, kAudioDevicePropertyDeviceUID);
    CFStringRef name = CopyStringProperty(device, kAudioObjectPropertyName);
    printf("{\"uid\":");
    PrintJsonString(uid);
    printf(",\"name\":");
    PrintJsonString(name);
    printf("}");
    if (uid) CFRelease(uid);
    if (name) CFRelease(name);
}

static UInt32 CopyDevices(AudioObjectID** devices)
{
    AudioObjectPropertyAddress address =
        Address(kAudioHardwarePropertyDevices, kAudioObjectPropertyScopeGlobal);
    UInt32 size = 0;
    if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &address, 0, NULL, &size) != noErr) {
        return 0;
    }
    *devices = malloc(size);
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &address, 0, NULL, &size, *devices) != noErr) {
        free(*devices);
        *devices = NULL;
        return 0;
    }
    return size / sizeof(AudioObjectID);
}

static AudioObjectID DefaultInput(void)
{
    AudioObjectPropertyAddress address =
        Address(kAudioHardwarePropertyDefaultInputDevice, kAudioObjectPropertyScopeGlobal);
    AudioObjectID device = kAudioObjectUnknown;
    UInt32 size = sizeof(device);
    AudioObjectGetPropertyData(kAudioObjectSystemObject, &address, 0, NULL, &size, &device);
    return device;
}

static AudioObjectID FindInputByUid(const char* uid)
{
    AudioObjectID* devices = NULL;
    UInt32 count = CopyDevices(&devices);
    AudioObjectID found = kAudioObjectUnknown;
    CFStringRef wanted = CFStringCreateWithCString(NULL, uid, kCFStringEncodingUTF8);
    for (UInt32 i = 0; i < count && found == kAudioObjectUnknown; i++) {
        CFStringRef candidate = CopyStringProperty(devices[i], kAudioDevicePropertyDeviceUID);
        if (candidate && HasInput(devices[i]) && CFStringCompare(candidate, wanted, 0) == kCFCompareEqualTo) {
            found = devices[i];
        }
        if (candidate) CFRelease(candidate);
    }
    CFRelease(wanted);
    free(devices);
    return found;
}

// Must match driver/src/ParrotMicrophone.cpp.
#define DRIVER_BUNDLE_ID "com.nabukhotnyi.parrot.driver"
static const AudioObjectPropertySelector kOwnerPidProperty = 'ownr';

static AudioObjectID FindPlugin(void)
{
    // The bundle ID goes in the qualifier; the plug-in's object ID comes back as the data.
    CFStringRef bundleID = CFSTR(DRIVER_BUNDLE_ID);
    AudioObjectID plugin = kAudioObjectUnknown;
    AudioObjectPropertyAddress address =
        Address(kAudioHardwarePropertyTranslateBundleIDToPlugIn, kAudioObjectPropertyScopeGlobal);
    UInt32 size = sizeof(plugin);
    AudioObjectGetPropertyData(
        kAudioObjectSystemObject, &address, sizeof(bundleID), &bundleID, &size, &plugin);
    return plugin;
}

static int SetOwner(const char* pidString)
{
    AudioObjectID plugin = FindPlugin();
    if (plugin == kAudioObjectUnknown) {
        fprintf(stderr, "Parrot Microphone driver is not loaded\n");
        return 2;
    }
    AudioObjectPropertyAddress address = Address(kOwnerPidProperty, kAudioObjectPropertyScopeGlobal);
    if (!AudioObjectHasProperty(plugin, &address)) {
        fprintf(stderr, "Parrot Microphone driver is too old to support set-owner\n");
        return 4;
    }
    SInt32 pid = (SInt32)strtol(pidString, NULL, 10);
    CFNumberRef number = CFNumberCreate(NULL, kCFNumberSInt32Type, &pid);
    CFPropertyListRef value = number;
    OSStatus status = AudioObjectSetPropertyData(plugin, &address, 0, NULL, sizeof(value), &value);
    CFRelease(number);
    if (status != noErr) {
        fprintf(stderr, "Could not set owner (OSStatus %d)\n", (int)status);
        return 3;
    }
    return 0;
}

#define PARROT_MIC_UID "com.nabukhotnyi.parrot.microphone"

static bool HasOutput(AudioObjectID device)
{
    AudioObjectPropertyAddress address =
        Address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput);
    UInt32 size = 0;
    return AudioObjectGetPropertyDataSize(device, &address, 0, NULL, &size) == noErr && size > 0;
}

static bool IsParrotMic(AudioObjectID device)
{
    CFStringRef uid = CopyStringProperty(device, kAudioDevicePropertyDeviceUID);
    bool result = uid && CFStringCompare(uid, CFSTR(PARROT_MIC_UID), 0) == kCFCompareEqualTo;
    if (uid) CFRelease(uid);
    return result;
}

/** Real speakers/headphones: headphones first (the user plugged them in on purpose). */
static int OutputScore(AudioObjectID device)
{
    AudioObjectPropertyAddress address =
        Address(kAudioDevicePropertyTransportType, kAudioObjectPropertyScopeGlobal);
    UInt32 transport = 0, size = sizeof(transport);
    AudioObjectGetPropertyData(device, &address, 0, NULL, &size, &transport);
    switch (transport) {
    case kAudioDeviceTransportTypeVirtual:
    case kAudioDeviceTransportTypeAggregate:
    case kAudioDeviceTransportTypeAutoAggregate:
        return 0;
    case kAudioDeviceTransportTypeBluetooth:
    case kAudioDeviceTransportTypeBluetoothLE:
    case kAudioDeviceTransportTypeUSB:
        return 3;
    case kAudioDeviceTransportTypeBuiltIn:
        return 2;
    default:
        return 1;
    }
}

static int AvoidDefaultOutput(void)
{
    const AudioObjectPropertySelector selectors[] = {
        kAudioHardwarePropertyDefaultOutputDevice,
        kAudioHardwarePropertyDefaultSystemOutputDevice,
    };
    for (size_t i = 0; i < sizeof(selectors) / sizeof(selectors[0]); i++) {
        AudioObjectPropertyAddress address = Address(selectors[i], kAudioObjectPropertyScopeGlobal);
        AudioObjectID current = kAudioObjectUnknown;
        UInt32 size = sizeof(current);
        AudioObjectGetPropertyData(kAudioObjectSystemObject, &address, 0, NULL, &size, &current);
        if (current == kAudioObjectUnknown || !IsParrotMic(current)) continue;

        AudioObjectID* devices = NULL;
        UInt32 count = CopyDevices(&devices);
        AudioObjectID best = kAudioObjectUnknown;
        int bestScore = 0;
        for (UInt32 d = 0; d < count; d++) {
            if (!HasOutput(devices[d]) || IsParrotMic(devices[d])) continue;
            int score = OutputScore(devices[d]);
            if (score > bestScore) {
                best = devices[d];
                bestScore = score;
            }
        }
        free(devices);
        if (best == kAudioObjectUnknown) continue;
        AudioObjectSetPropertyData(kAudioObjectSystemObject, &address, 0, NULL, sizeof(best), &best);
        printf("moved %s to ", i == 0 ? "default output" : "system sounds output");
        PrintDevice(best);
        printf("\n");
    }
    return 0;
}

int main(int argc, char** argv)
{
    if (argc == 2 && strcmp(argv[1], "get-default-input") == 0) {
        AudioObjectID device = DefaultInput();
        if (device == kAudioObjectUnknown) {
            printf("null\n");
        } else {
            PrintDevice(device);
            printf("\n");
        }
        return 0;
    }

    if (argc == 2 && strcmp(argv[1], "list-inputs") == 0) {
        AudioObjectID* devices = NULL;
        UInt32 count = CopyDevices(&devices);
        bool first = true;
        printf("[");
        for (UInt32 i = 0; i < count; i++) {
            if (!HasInput(devices[i])) continue;
            if (!first) printf(",");
            PrintDevice(devices[i]);
            first = false;
        }
        printf("]\n");
        free(devices);
        return 0;
    }

    if (argc == 3 && strcmp(argv[1], "set-default-input") == 0) {
        AudioObjectID device = FindInputByUid(argv[2]);
        if (device == kAudioObjectUnknown) {
            fprintf(stderr, "No input device with UID %s\n", argv[2]);
            return 2;
        }
        AudioObjectPropertyAddress address =
            Address(kAudioHardwarePropertyDefaultInputDevice, kAudioObjectPropertyScopeGlobal);
        OSStatus status =
            AudioObjectSetPropertyData(kAudioObjectSystemObject, &address, 0, NULL, sizeof(device), &device);
        if (status != noErr) {
            fprintf(stderr, "Could not set default input (OSStatus %d)\n", (int)status);
            return 3;
        }
        return 0;
    }

    if (argc == 2 && strcmp(argv[1], "avoid-default-output") == 0) {
        return AvoidDefaultOutput();
    }

    if (argc == 3 && strcmp(argv[1], "set-owner") == 0) {
        return SetOwner(argv[2]);
    }

    fprintf(stderr,
        "usage: parrot-audio get-default-input | list-inputs | set-default-input <uid> | set-owner <pid> "
        "| avoid-default-output\n");
    return 64;
}
