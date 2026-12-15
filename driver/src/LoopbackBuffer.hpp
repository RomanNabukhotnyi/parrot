#pragma once

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <vector>

// Ring buffer addressed by absolute device sample time.
//
// The device's output side writes the mixed output for sample time T; input
// clients (Discord, Zoom, ...) later read sample time T back. Frames that were
// never written, or have been overwritten since, read as silence, so a stopped
// writer never replays stale audio.
class LoopbackBuffer
{
public:
    LoopbackBuffer(uint32_t frames, uint32_t bytesPerFrame)
        : frames_(frames)
        , bytesPerFrame_(bytesPerFrame)
        , data_(size_t(frames) * bytesPerFrame)
    {
    }

    void Write(int64_t time, const void* src, uint32_t count)
    {
        auto bytes = static_cast<const uint8_t*>(src);
        if (count > frames_) {
            bytes += size_t(count - frames_) * bytesPerFrame_;
            time += count - frames_;
            count = frames_;
        }
        if (time != writeEnd_.load(std::memory_order_acquire)) {
            // Discontinuity: nothing before `time` belongs to this run.
            runStart_.store(time, std::memory_order_release);
        }

        uint32_t index = Index(time);
        uint32_t first = std::min(count, frames_ - index);
        std::memcpy(&data_[size_t(index) * bytesPerFrame_], bytes, size_t(first) * bytesPerFrame_);
        std::memcpy(&data_[0], bytes + size_t(first) * bytesPerFrame_,
            size_t(count - first) * bytesPerFrame_);

        writeEnd_.store(time + count, std::memory_order_release);
    }

    void Read(int64_t time, void* dst, uint32_t count) const
    {
        auto out = static_cast<uint8_t*>(dst);
        std::memset(out, 0, size_t(count) * bytesPerFrame_);

        int64_t end = writeEnd_.load(std::memory_order_acquire);
        int64_t start = std::max(runStart_.load(std::memory_order_acquire), end - int64_t(frames_));
        int64_t from = std::max(time, start);
        int64_t to = std::min(time + int64_t(count), end);
        if (from >= to) {
            return;
        }

        uint32_t n = uint32_t(to - from);
        uint32_t index = Index(from);
        uint32_t first = std::min(n, frames_ - index);
        out += size_t(from - time) * bytesPerFrame_;
        std::memcpy(out, &data_[size_t(index) * bytesPerFrame_], size_t(first) * bytesPerFrame_);
        std::memcpy(out + size_t(first) * bytesPerFrame_, &data_[0], size_t(n - first) * bytesPerFrame_);
    }

private:
    uint32_t Index(int64_t time) const
    {
        int64_t m = time % int64_t(frames_);
        return uint32_t(m < 0 ? m + frames_ : m);
    }

    const uint32_t frames_;
    const uint32_t bytesPerFrame_;
    std::vector<uint8_t> data_;
    std::atomic<int64_t> runStart_ { 0 };
    std::atomic<int64_t> writeEnd_ { 0 };
};
