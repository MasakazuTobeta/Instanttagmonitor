// SPDX-License-Identifier: Apache-2.0
#include <array>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <memory>
#include <sstream>
#include <string>
#include <utility>
#include <vector>
#include "aruco3cuda/apriltag/small_cpu/detector.hpp"
#include "aruco3cuda/apriltag/small_cpu/video_detector.hpp"
#include "aruco3cuda/dictionary.hpp"
#include "cpu_video_detector.hpp"
#include "triorb_detector.hpp"

namespace {
struct ArcFamily {
    std::uint32_t mask;
    const char* name;
    const char* dictionary;
    const aruco3cuda::DictionaryTable* table = nullptr;
    std::unique_ptr<aruco3cuda::cpu::CpuVideoDetector> reader;
    std::unique_ptr<aruco3cuda::cpu::CpuDetector> crop;
};
// Keep the original 6x6 worker ID and bit position.
std::array<ArcFamily, 3> arcs{{
    {1U << 23, "TriOrb512", "DICT_TRIORB_ARC_6X6"},
    {1U << 24, "TriOrb_Arc_5x5", "DICT_TRIORB_ARC_5X5"},
    {1U << 25, "TriOrb_Arc_7x7", "DICT_TRIORB_ARC_7X7"},
}};
constexpr std::uint32_t kTriOrb = ((1U << arcs.size()) - 1) << 23;
constexpr std::uint32_t kSupported = 1U | kTriOrb | (((1U << 16) - 1) << 7);
const std::array<const char*, 16> dictionaries{
        "DICT_4X4_50", "DICT_4X4_100", "DICT_4X4_250", "DICT_4X4_1000",
        "DICT_5X5_50", "DICT_5X5_100", "DICT_5X5_250", "DICT_5X5_1000",
        "DICT_6X6_50", "DICT_6X6_100", "DICT_6X6_250", "DICT_6X6_1000",
        "DICT_7X7_50", "DICT_7X7_100", "DICT_7X7_250", "DICT_7X7_1000"};
std::unique_ptr<aruco3cuda::apriltag_small_cpu::VideoDetector> video;
std::unique_ptr<aruco3cuda::apriltag_small_cpu::Detector> tag36_crop;
std::array<std::unique_ptr<aruco3cuda::cpu::CpuDetector>, 16> readers;
// Smaller OpenCV dictionaries are prefixes. Share a scan only when the
// larger dictionary accepts the same number of corrected bits.
struct Scan {
    std::size_t reader;
    int side;
    int corrections;
    std::vector<const aruco3cuda::DictionaryTable*> families;
    std::uint32_t mask = 0;
};
std::vector<Scan> scans;
std::vector<std::uint8_t> pixels;
std::uint32_t selection = 1;
double focal_px = 0;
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
            const Corners& corners, const triorb::Detection* tag = nullptr) {
    if (!first)
        out << ',';
    first = false;
    out << "{\"id\":" << id << ",\"family\":\"" << family << "\",\"corners\":[";
    for (int i = 0; i < 4; ++i) {
        if (i)
            out << ',';
        out << "{\"x\":" << corners[i].x << ",\"y\":" << corners[i].y << '}';
    }
    out << ']';
    if (tag) {
        out << ",\"refined\":" << (tag->refined ? "true" : "false");
        if (tag->pose) {
            const auto& t = tag->pose->translation;
            out << ",\"translation\":[" << t[0] << ',' << t[1] << ',' << t[2]
                << "],\"poseErrorPx\":" << tag->pose->error_px;
        }
    }
    out << '}';
}
}  // namespace

extern "C" {
int st_init() {
    try {
        cv::setNumThreads(1);
        video = std::make_unique<aruco3cuda::apriltag_small_cpu::VideoDetector>();
        tag36_crop.reset();
        for (auto& arc : arcs) {
            arc.reader.reset();
            arc.crop.reset();
        }
        readers = {};
        selection = 1;
        focal_px = 0;
        scans.clear();
        invalidate_image();
        return 1;
    } catch (...) {
        return 0;
    }
}
void st_reset() {
    if (video)
        video->reset();
    for (auto& arc : arcs)
        if (arc.reader)
            arc.reader->reset();
    invalidate_image();
}
int st_set_focal_px(double value) {
    if (!std::isfinite(value) || value < 0)
        return 0;
    focal_px = value;
    return 1;
}
int st_set_families(std::uint32_t mask) {
    if (mask & ~kSupported)
        return 0;
    try {
        aruco3cuda::DetectorConfig config;
        // Keep small camera tags above the candidate perimeter cutoff.
        config.min_side_length_canonical_img_px_ = 16;
        config.min_marker_length_ratio_original_img_ = 0.006F;
        std::vector<Scan> selected;
        for (std::size_t i = 0; i < readers.size(); ++i) {
            if (!(mask & (1U << (i + 7))))
                continue;
            const auto* table = aruco3cuda::find_builtin_dictionary(dictionaries[i]);
            if (!table)
                return 0;
            const int corrections = static_cast<int>(table->max_correction_bits_ * config.error_correction_rate_);
            if (selected.empty() || selected.back().side != table->marker_size_ ||
                selected.back().corrections != corrections)
                selected.push_back({i, table->marker_size_, corrections, {}});
            selected.back().reader = i;
            selected.back().mask |= 1U << (i + 7);
            selected.back().families.push_back(table);
        }
        for (const auto& scan : selected) {
            const auto i = scan.reader;
            if (readers[i])
                continue;
            auto reader = std::make_unique<aruco3cuda::cpu::CpuDetector>();
            std::string error;
            aruco3cuda::cpu::CpuOptions options;
            options.parallel_windows_ = false;
            options.parallel_decode_ = false;
            options.shared_square_payload_ = true;
            if (reader->initialize(dictionaries[i], config, &error, options) != aruco3cuda::Status::kOk)
                return 0;
            readers[i] = std::move(reader);
        }
        for (auto& arc : arcs) {
            if (!(mask & arc.mask) || arc.reader)
                continue;
            arc.table = aruco3cuda::find_builtin_dictionary(arc.dictionary);
            if (!arc.table)
                return 0;
            auto reader = std::make_unique<aruco3cuda::cpu::CpuVideoDetector>();
            aruco3cuda::cpu::CpuVideoOptions options;
            options.refresh_interval_ = 12;
            options.detector_options_.sampled_square_stride_px_ = 2;
            aruco3cuda::DetectorConfig arc_config;
            arc_config.error_correction_rate_ = 1.0;  // Preserve the camera's one-bit tolerance.
            if (reader->initialize(arc.dictionary, arc_config, nullptr, options) !=
                aruco3cuda::Status::kOk)
                return 0;
            arc.reader = std::move(reader);
        }
        if (selection != mask)
            st_reset();
        scans = std::move(selected);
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
}  // extern "C"

namespace {
// A crop may jump to a different tag every call. Keep it out of both video histories.
bool read_arc(ArcFamily& arc, const cv::Mat& gray, bool crop, aruco3cuda::cpu::CpuResult& tags) {
    if (!crop) {
        aruco3cuda::cpu::CpuVideoResult frame;
        if (!arc.reader || arc.reader->detect(gray, &frame) != aruco3cuda::Status::kOk)
            return false;
        tags = std::move(frame.detections_);
        return true;
    }
    if (!arc.crop) {
        auto reader = std::make_unique<aruco3cuda::cpu::CpuDetector>();
        aruco3cuda::DetectorConfig config;
        config.error_correction_rate_ = 1.0;
        aruco3cuda::cpu::CpuOptions options;
        options.sampled_square_stride_px_ = 2;
        if (reader->initialize(arc.dictionary, config, nullptr, options) != aruco3cuda::Status::kOk)
            return false;
        arc.crop = std::move(reader);
    }
    return arc.crop->detect(gray, &tags) == aruco3cuda::Status::kOk;
}

const Result* detect(std::uint32_t mask, const triorb::Camera& camera, bool crop) {
    result = {};
    if (!video || width <= 0 || height <= 0)
        return &result;
    try {
        cv::Mat gray(height, width, CV_8UC1, pixels.data(), stride);
        std::ostringstream out;
        out << std::setprecision(9) << '[';
        bool first = true;
        if (mask & 1U) {
            if (crop) {
                if (!tag36_crop)
                    tag36_crop = std::make_unique<aruco3cuda::apriltag_small_cpu::Detector>();
                tag36_crop->reset();
            }
            for (const auto& tag : crop ? tag36_crop->detect(gray) : video->detect(gray))
                append(out, first, tag.id_, "tag36h11", tag.corners_px_);
        }
        for (auto& arc : arcs) {
            if (!(mask & arc.mask))
                continue;
            aruco3cuda::cpu::CpuResult tags;
            if (!read_arc(arc, gray, crop, tags))
                return &result;
            for (const auto& tag : triorb::locate_tags(gray, camera, *arc.table, std::move(tags)))
                append(out, first, tag.id, arc.name, tag.corners, &tag);
        }
        for (const auto& scan : scans) {
            if (!(scan.mask & mask))
                continue;
            const auto i = scan.reader;
            aruco3cuda::cpu::CpuResult tags;
            std::string error;
            if (!readers[i] || readers[i]->detect(gray, &tags, &error) != aruco3cuda::Status::kOk)
                return &result;
            for (std::size_t j = 0; j < tags.ids_.size(); ++j) {
                for (const auto* family : scan.families) {
                    if (tags.ids_[j] < family->code_count_)
                        append(out, first, tags.ids_[j], family->name_, tags.corners_[j]);
                }
            }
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
}  // namespace

extern "C" const Result* st_detect() {
    return detect(selection, {focal_px, {(width - 1) * 0.5, (height - 1) * 0.5}}, false);
}

extern "C" const Result* st_detect_region(std::uint32_t mask, double focal, double cx, double cy) {
    if (!(mask & selection) || (mask & (mask - 1)) || !std::isfinite(focal) || focal < 0 ||
        !std::isfinite(cx) || !std::isfinite(cy)) {
        result = {};
        return &result;
    }
    return detect(mask, {focal, {cx, cy}}, true);
}
