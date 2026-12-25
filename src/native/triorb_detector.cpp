// SPDX-License-Identifier: Apache-2.0
#include "triorb_detector.hpp"

#include <algorithm>
#include <cmath>
#include <utility>
#include <opencv2/calib3d.hpp>
#include <opencv2/imgproc.hpp>

namespace triorb {
namespace {
using Points = std::vector<cv::Point2f>;

// An alternating 2x2 block has a measurable junction at its center. Include
// the one-cell black border when expressing its position in the full grid.
Points junctions(int side, aruco3cuda::MarkerCode code) {
    const auto bit = [code](int i) { return (code >> i) & 1U; };
    Points points;
    for (int y = 0; y < side - 1; ++y) {
        for (int x = 0; x < side - 1; ++x) {
            const int i = y * side + x;
            if (bit(i) == bit(i + side + 1) && bit(i + 1) == bit(i + side) && bit(i) != bit(i + 1))
                points.emplace_back(x + 2, y + 2);
        }
    }
    return points;
}

double shortest_edge(const Points& corners) {
    double shortest = cv::norm(corners.back() - corners.front());
    for (std::size_t i = 1; i < corners.size(); ++i)
        shortest = std::min(shortest, cv::norm(corners[i] - corners[i - 1]));
    return shortest;
}

bool refine(const cv::Mat& gray, const aruco3cuda::DictionaryTable& table, int id, Points& corners) {
    const float side = table.marker_size_ + 2;
    const double pitch = shortest_edge(corners) / side;
    if (pitch < 4)
        return false;
    const auto grid = junctions(table.marker_size_, table.codes_[4 * id]);
    if (grid.size() < 4)
        return false;
    const Points boundary{{0, 0}, {side, 0}, {side, side}, {0, side}};
    Points predicted;
    cv::perspectiveTransform(grid, predicted, cv::getPerspectiveTransform(boundary, corners));
    Points observed = predicted;
    const int radius = std::max(2, static_cast<int>(0.4 * pitch));
    cv::cornerSubPix(gray, observed, {radius, radius}, {-1, -1},
                     {cv::TermCriteria::COUNT | cv::TermCriteria::EPS, 25, 0.001});
    Points source = boundary, target = corners;
    for (std::size_t i = 0; i < grid.size(); ++i) {
        if (cv::norm(observed[i] - predicted[i]) <= 0.3 * pitch) {
            source.push_back(grid[i]);
            target.push_back(observed[i]);
        }
    }
    if (source.size() < boundary.size() + 4)
        return false;
    const auto fit = cv::findHomography(source, target);
    if (fit.empty())
        return false;
    Points adjusted;
    cv::perspectiveTransform(boundary, adjusted, fit);
    if (!cv::checkRange(adjusted) || cv::norm(corners, adjusted, cv::NORM_INF) > 0.3 * pitch)
        return false;
    corners.swap(adjusted);
    return true;
}

std::optional<Pose> locate(Points corners, const Camera& intrinsics) {
    // Coordinates in physical marker-side units keep the size registry in the app.
    static const std::vector<cv::Point3d> square{
        {-0.5, -0.5, 0}, {0.5, -0.5, 0}, {0.5, 0.5, 0}, {-0.5, 0.5, 0}};
    const cv::Matx33d camera(intrinsics.focal_px, 0, intrinsics.principal.x,
                             0, intrinsics.focal_px, intrinsics.principal.y,
                             0, 0, 1);
    // A cyclic shift preserves the center and keeps IPPE away from a numerically
    // unstable half-turn. Leave the caller's decoded corner order untouched.
    const auto first = std::min_element(corners.begin(), corners.end(), [](auto a, auto b) {
        return a.x + a.y < b.x + b.y;
    });
    std::rotate(corners.begin(), first, corners.end());
    const std::vector<cv::Point2d> image(corners.begin(), corners.end());
    cv::Vec3d rotation, translation;
    if (!cv::solvePnP(square, image, camera, cv::noArray(), rotation, translation, false,
                      cv::SOLVEPNP_IPPE) || !cv::checkRange(translation) || translation[2] <= 0)
        return {};
    std::vector<cv::Point2d> projected;
    cv::projectPoints(square, rotation, translation, camera, cv::noArray(), projected);
    double sum = 0;
    for (std::size_t i = 0; i < square.size(); ++i) {
        const auto error = projected[i] - image[i];
        sum += error.dot(error);
    }
    const double rms = std::sqrt(sum / square.size());
    if (!std::isfinite(rms) || rms > std::max(1.5, 0.025 * shortest_edge(corners)))
        return {};
    return Pose{translation, rms};
}
}  // namespace

std::vector<Detection> locate_tags(const cv::Mat& gray, const Camera& camera,
                                   const aruco3cuda::DictionaryTable& table,
                                   aruco3cuda::cpu::CpuResult tags) {
    std::vector<Detection> results;
    for (std::size_t i = 0; i < tags.ids_.size(); ++i) {
        Detection tag{tags.ids_[i], std::move(tags.corners_[i]), false, {}};
        try {
            tag.refined = refine(gray, table, tag.id, tag.corners);
            if (camera.focal_px > 0)
                tag.pose = locate(tag.corners, camera);
        } catch (const cv::Exception&) {
            // A degenerate fit must not discard a decoded ID or other detections.
        }
        results.push_back(std::move(tag));
    }
    return results;
}
}  // namespace triorb
