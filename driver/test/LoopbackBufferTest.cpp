#include "../src/LoopbackBuffer.hpp"

#include <cstdio>
#include <cstdlib>
#include <vector>

static int failures = 0;
#define CHECK(cond)                                                    \
    do {                                                               \
        if (!(cond)) {                                                 \
            std::fprintf(stderr, "%s:%d: CHECK(%s)\n", __FILE__, __LINE__, #cond); \
            failures++;                                                \
        }                                                              \
    } while (0)

static std::vector<float> Ramp(int64_t from, uint32_t n)
{
    std::vector<float> v(n);
    for (uint32_t i = 0; i < n; i++) v[i] = float(from + i);
    return v;
}

static std::vector<float> ReadAt(const LoopbackBuffer& b, int64_t t, uint32_t n)
{
    std::vector<float> v(n, -1.f);
    b.Read(t, v.data(), n);
    return v;
}

int main()
{
    const uint32_t ring = 16;
    {
        LoopbackBuffer b(ring, sizeof(float));
        CHECK(ReadAt(b, 0, 4) == std::vector<float>(4, 0.f)); // nothing written: silence
        b.Write(0, Ramp(0, 8).data(), 8);
        CHECK(ReadAt(b, 2, 4) == Ramp(2, 4));
        // Partly ahead of the writer: unwritten frames are silent.
        auto v = ReadAt(b, 6, 4);
        CHECK(v[0] == 6 && v[1] == 7 && v[2] == 0 && v[3] == 0);
    }
    {
        // Wrap-around over many laps.
        LoopbackBuffer b(ring, sizeof(float));
        for (int64_t t = 0; t < 100; t += 5) b.Write(t, Ramp(t, 5).data(), 5);
        CHECK(ReadAt(b, 90, 10) == Ramp(90, 10));
        // Frames older than one ring (< 84) were overwritten and read as silence.
        auto v = ReadAt(b, 80, 6);
        CHECK(v[0] == 0 && v[3] == 0 && v[4] == 84 && v[5] == 85);
    }
    {
        // A gap in writing must not replay stale data from earlier laps.
        LoopbackBuffer b(ring, sizeof(float));
        b.Write(0, Ramp(0, 16).data(), 16);
        b.Write(40, Ramp(40, 4).data(), 4);
        auto v = ReadAt(b, 36, 8);
        CHECK(v[0] == 0 && v[3] == 0 && v[4] == 40 && v[7] == 43);
    }
    {
        // Writes larger than the ring keep the newest frames.
        LoopbackBuffer b(ring, sizeof(float));
        b.Write(0, Ramp(0, 40).data(), 40);
        CHECK(ReadAt(b, 24, 16) == Ramp(24, 16));
        CHECK(ReadAt(b, 20, 4) == std::vector<float>(4, 0.f));
    }
    {
        // Stereo frames.
        LoopbackBuffer b(ring, 2 * sizeof(float));
        float in[6] = { 1, -1, 2, -2, 3, -3 };
        b.Write(14, in, 3); // wraps
        float out[6] = {};
        b.Read(14, out, 3);
        CHECK(std::equal(in, in + 6, out));
    }
    if (failures) return EXIT_FAILURE;
    std::puts("LoopbackBuffer: all tests passed");
    return EXIT_SUCCESS;
}
