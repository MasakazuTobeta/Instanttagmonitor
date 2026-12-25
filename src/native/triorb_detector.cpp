// SPDX-License-Identifier: Apache-2.0
#include "triorb_detector.hpp"

#include <algorithm>
#include <cmath>
#include <iterator>
#include <utility>
#include <opencv2/calib3d.hpp>
#include <opencv2/imgproc.hpp>
#include <opencv2/objdetect/aruco_detector.hpp>

namespace triorb {
namespace {
using Points = std::vector<cv::Point2f>;
constexpr const char* codes[] = {
#include "triorb512.inc"
};
static_assert(std::size(codes) == 512);
const Points boundary{{0, 0}, {8, 0}, {8, 8}, {0, 8}};

cv::aruco::ArucoDetector make_detector() {
    cv::Mat dictionary;
    for (const auto code : codes) {
        cv::Mat bits(6, 6, CV_8U);
        for (int i = 0; i < 36; ++i)
            bits.data[i] = code[i] - '0';
        dictionary.push_back(cv::aruco::Dictionary::getByteListFromBits(bits));
    }
    cv::aruco::DetectorParameters params;
    params.cornerRefinementMethod = cv::aruco::CORNER_REFINE_SUBPIX;
    params.errorCorrectionRate = 1.0;
    return cv::aruco::ArucoDetector(cv::aruco::Dictionary(dictionary, 6, 1), params);
}

// An alternating 2x2 block has a measurable junction at its center. Include
// the one-cell black border when expressing its position in the 8x8 grid.
Points junctions(int id) {
    const auto code = codes[id];
    Points points;
    for (int y = 0; y < 5; ++y) {
        for (int x = 0; x < 5; ++x) {
            const int i = y * 6 + x;
            if (code[i] == code[i + 7] && code[i + 1] == code[i + 6] && code[i] != code[i + 1])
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

bool refine(const cv::Mat& gray, int id, Points& corners) {
    const double pitch = shortest_edge(corners) / 8;
    if (pitch < 4)
        return false;
    const auto grid = junctions(id);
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

std::optional<Pose> locate(Points corners, cv::Size size, double focal_px) {
    // Coordinates in physical marker-side units keep the size registry in the app.
    static const std::vector<cv::Point3d> square{
        {-0.5, -0.5, 0}, {0.5, -0.5, 0}, {0.5, 0.5, 0}, {-0.5, 0.5, 0}};
    const cv::Matx33d camera(focal_px, 0, (size.width - 1) * 0.5,
                             0, focal_px, (size.height - 1) * 0.5,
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

std::vector<Detection> detect(const cv::Mat& gray, double focal_px) {
    static auto detector = make_detector();
    std::vector<Points> quads;
    std::vector<int> ids;
    detector.detectMarkers(gray, quads, ids);
    std::vector<Detection> results;
    for (std::size_t i = 0; i < ids.size(); ++i) {
        Detection tag{ids[i], std::move(quads[i]), false, {}};
        try {
            tag.refined = refine(gray, tag.id, tag.corners);
            if (focal_px > 0)
                tag.pose = locate(tag.corners, gray.size(), focal_px);
        } catch (const cv::Exception&) {
            // A degenerate fit must not discard a decoded ID or other detections.
        }
        results.push_back(std::move(tag));
    }
    return results;
}
}  // namespace triorb
