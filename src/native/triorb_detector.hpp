// SPDX-License-Identifier: Apache-2.0
#pragma once

#include <optional>
#include <vector>
#include <opencv2/core.hpp>

namespace triorb {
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

std::vector<Detection> detect(const cv::Mat& gray, double focal_px);
}  // namespace triorb
