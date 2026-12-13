// SPDX-License-Identifier: Apache-2.0
#include <array>
#include <cstdint>
#include <iomanip>
#include <memory>
#include <sstream>
#include <string>
#include <vector>
#include "aruco3cuda/apriltag/small_cpu/video_detector.hpp"
#include "cpu_detector.hpp"

namespace {
constexpr std::uint32_t kSupported = 1U | (((1U << 16) - 1) << 7);
const std::array<const char*, 16> dictionaries{
        "DICT_4X4_50", "DICT_4X4_100", "DICT_4X4_250", "DICT_4X4_1000",
        "DICT_5X5_50", "DICT_5X5_100", "DICT_5X5_250", "DICT_5X5_1000",
        "DICT_6X6_50", "DICT_6X6_100", "DICT_6X6_250", "DICT_6X6_1000",
        "DICT_7X7_50", "DICT_7X7_100", "DICT_7X7_250", "DICT_7X7_1000"};
std::unique_ptr<aruco3cuda::apriltag_small_cpu::VideoDetector> video;
std::array<std::unique_ptr<aruco3cuda::cpu::CpuDetector>, 16> readers;
std::vector<std::uint8_t> pixels;
std::uint32_t selection = 1;
int width = 0, height = 0, stride = 0;
std::string json;
struct Result {
    std::uint32_t length, pointer;
} result{};

void invalidate_image() {
    width = height = stride = 0;
    result = {};
}

template <class Corners>
void append(std::ostringstream& out, bool& first, int id, const char* family,
            const Corners& corners) {
    if (!first)
        out << ',';
    first = false;
    out << "{\"id\":" << id << ",\"family\":\"" << family << "\",\"corners\":[";
    for (int i = 0; i < 4; ++i) {
        if (i)
            out << ',';
        out << "{\"x\":" << corners[i].x << ",\"y\":" << corners[i].y << '}';
    }
    out << "]}";
}
}  // namespace

extern "C" {
int st_init() {
    try {
        cv::setNumThreads(1);
        video = std::make_unique<aruco3cuda::apriltag_small_cpu::VideoDetector>();
        readers = {};
        invalidate_image();
        return 1;
    } catch (...) {
        return 0;
    }
}
void st_reset() {
    if (video)
        video->reset();
    invalidate_image();
}
int st_set_families(std::uint32_t mask) {
    if (mask & ~kSupported)
        return 0;
    try {
        for (std::size_t i = 0; i < readers.size(); ++i) {
            if (!(mask & (1U << (i + 7))) || readers[i])
                continue;
            auto reader = std::make_unique<aruco3cuda::cpu::CpuDetector>();
            std::string error;
            aruco3cuda::cpu::CpuOptions options;
            options.parallel_windows_ = false;
            options.parallel_decode_ = false;
            options.shared_square_payload_ = true;
            if (reader->initialize(dictionaries[i], {}, &error, options) != aruco3cuda::Status::kOk)
                return 0;
            readers[i] = std::move(reader);
        }
        if (selection != mask && video)
            video->reset();
        selection = mask;
        return 1;
    } catch (...) {
        return 0;
    }
}
std::uint8_t* st_set_img_buffer(int w, int h, int pitch) {
    invalidate_image();
    if (w <= 0 || h <= 0 || pitch < w || w > 8192 || h > 8192 || pitch > 32768 ||
        static_cast<std::uint64_t>(pitch) * h > 64U * 1024U * 1024U)
        return nullptr;
    try {
        pixels.resize(static_cast<std::size_t>(pitch) * h);
        width = w;
        height = h;
        stride = pitch;
        return pixels.data();
    } catch (...) {
        return nullptr;
    }
}
const Result* st_detect() {
    result = {};
    if (!video || width <= 0 || height <= 0)
        return &result;
    try {
        cv::Mat gray(height, width, CV_8UC1, pixels.data(), stride);
        std::ostringstream out;
        out << std::setprecision(9) << '[';
        bool first = true;
        if (selection & 1U) {
            for (const auto& tag : video->detect(gray))
                append(out, first, tag.id_, "tag36h11", tag.corners_px_);
        }
        for (std::size_t i = 0; i < readers.size(); ++i) {
            if (!(selection & (1U << (i + 7))))
                continue;
            aruco3cuda::cpu::CpuResult tags;
            std::string error;
            if (!readers[i] || readers[i]->detect(gray, &tags, &error) != aruco3cuda::Status::kOk)
                return &result;
            for (std::size_t j = 0; j < tags.ids_.size(); ++j)
                append(out, first, tags.ids_[j], dictionaries[i], tags.corners_[j]);
        }
        out << ']';
        json = out.str();
        result = {static_cast<std::uint32_t>(json.size()),
                  reinterpret_cast<std::uintptr_t>(json.data())};
        return &result;
    } catch (...) {
        return &result;
    }
}
}
