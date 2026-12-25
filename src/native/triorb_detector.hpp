// SPDX-License-Identifier: Apache-2.0
#pragma once

#include "cpu_detector.hpp"
#include "aruco3cuda/dictionary.hpp"

#include <optional>
#include <vector>
#include <opencv2/core.hpp>

namespace triorb {
struct Camera {
    double focal_px;
    cv::Point2d principal;
};

struct Pose {
    // Camera axes: right, down, forward. The unit is the black square's side.
    cv::Vec3d translation;
    double error_px;
};

struct Detection {
    int id;
    std::vector<cv::Point2f> corners;
    bool refined;
    std::optional<Pose> pose;
};

std::vector<Detection> locate_tags(const cv::Mat& gray, const Camera& camera,
                                   const aruco3cuda::DictionaryTable& table,
                                   aruco3cuda::cpu::CpuResult tags);
}  // namespace triorb
