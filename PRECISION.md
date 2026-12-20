# Precision and evaluation

PeepShow is an experimental video annotation tool. A single camera records a 2D projection. Depth, head rotation, lighting, eyelid motion and occlusion can all change where a gaze appears to land. The model supplies facial landmarks. The gaze estimator is a separate set of geometric heuristics. There is no validated real-world accuracy figure.

## Interview overlay

The [visual reference](https://x.com/0x_mohsin/status/2134234024612938198) shows rendered video. It does not supply the underlying model, camera calibration or ground-truth gaze. PeepShow uses its own estimator.

- MediaPipe supplies landmarks and the face transform. An additional crop pass searches for subjects missed in wide shots. The near eye can be used alone in profile. Low contrast, closed lids or unstable localization can leave gaps in the overlay.
- Iris displacement relative to the eye corners and eyelids is combined with head orientation and roll. The filtered estimate uses a shorter response time for large changes. The nose tip and iris centers guide the close-up. Both eye markers converge onto the estimated ray.
- The scene uses a lateral separation and relative depth supplied in metres, with a weak perspective approximation. The fixed-camera option uses the first usable horizontal separation between nose landmarks as its baseline. A large separation change reinitializes the scale. Camera pans, zoom, perspective changes and independent motion can invalidate these assumptions.
- Yaw is positive to the right. Pitch is positive upward. The face distance is the shortest estimated distance from a forward half-ray to the other eye midpoint in the assumed geometry. A 12 cm radius gives the face zone. Below the chin, a region based on face height and assumed depth serves as an upper-body proxy. The tracker does not measure torso shape, actual depth or intent. The 0.5 m tick and top-down view use the same approximate scale.
- The 0.76 m spacing is visible in the reference. The initial 0.06 m depth is an interpretation of its top-down diagram. The remaining defaults are implementation choices. Inspect and correct them for each shot.

### Reference comparison

A development check sampled the linked overlay once per second for 30 frames. Frames were decoded as JPEGs and fed to the local browser as a test stream. With the left observer and default settings, both faces were located in 30 samples. Six samples were withheld for contrast or lid visibility. Fourteen of the remaining 24 classifications agreed with the visible categories in that run. The comparison groups face, upper-body, passing in front, downward, camera and off-camera left. The displayed graphics are already present in the input and may influence tracking. These frames informed development, and the sparse check does not measure continuous motion or real-world accuracy. No third-party clip is bundled.

## Live ray preview

The default preview combines the projected head-forward axis with the iris offsets and smooths nearby bearings over time. It can show a single-frame estimate with a visible eye at least 10 processing pixels wide, including a near eye in a profile view. It rejects closed lids, low contrast, weak bearings and large disagreement. The angle is the line slope relative to horizontal in the image. A positive angle points downward. The crosshair is a drawing endpoint. It does not identify a fixation, depth or object of attention. Use strict modes for more conservative screening.

## What is measured in the strict modes

- Each eye uses an iris center, eye corners, upper and lower lids, iris width and a contrast check against surrounding image pixels. Both eyes of each required observer must pass. Widths below 15 processing pixels, lid gaps below 17% of eye width and large foreshortening are rejected.
- Direction mode subtracts optional per-eye baselines, scales the vertical signal and rotates the offsets into the image. It rejects weak or inconsistent shifts. At least three distinct frames spanning 80 ms must agree. A miss breaks the run.
- The line begins at the iris of the less foreshortened eye when eye widths differ by over 12%. Otherwise it starts at the iris on the side of the estimated direction. Face hit tests the ray against the detected face polygon and draws to the nearest crossing. A forehead crossing therefore remains a forehead crossing. Mutual mode additionally tests each ray against a radius of 24% of the target's inter-iris distance around either target iris.
- Calibrated point fits independent affine maps for the two eyes from four known looks and checks a fifth look. The fit rejects poor coverage and inconsistent reference points. The check must fall within 4% of the output diagonal. During playback both eye measurements must remain inside their respective calibration hulls, and the estimates must agree within 4.5% of the diagonal. These are acceptance thresholds, not error guarantees.
- The displayed endpoint is in output pixels measured from the top left. Manual lines have no evidentiary value as model predictions. Between keys the two endpoints move linearly, with no extrapolation beyond the marked interval.

## Before making an accuracy claim

1. Obtain consent and record known target positions and times independently of the tracker. Include blinks, occlusions, off-target looks and examples with no visible face. Preserve the source resolution and record lighting and camera geometry.
2. Reserve separate footage for evaluation. Exclude all calibration frames, including the check point. Keep settings fixed during evaluation. Report the number of subjects, clips and frames per condition.
3. For visible target frames, report coverage as accepted frames divided by eligible frames. On accepted frames compute Euclidean endpoint error in pixels and as a fraction of the frame diagonal. Report median and 95th percentile error alongside coverage. Evaluate direction separately from mapped endpoints.
4. Report false positives on negative frames, misses on positive frames and the rate of withheld decisions. Review performance by eye size, glasses, pose and lighting. Compare to the previous release on the same clips.
5. Keep private media outside source control. Publish only results and fixtures cleared for redistribution. Do not infer intent, attention, deception or medical status from these overlays.

The tests in this repository use synthetic geometry and browser interaction checks. These check implementation behavior. They do not measure human gaze accuracy.

## External baselines

- [Gaze-LLE](https://github.com/fkryan/gazelle) is the first candidate for interview footage. Its [inference code](https://github.com/fkryan/gazelle/blob/main/gazelle/model.py) takes a frame and a head box per subject and returns a target heatmap. The in/out variant also estimates whether the target is outside the frame. Compare the heatmap peak against labeled targets and use the in/out prediction to evaluate missed and false face hits.
- [ptgaze](https://github.com/hysts/pytorch_mpiigaze_demo) is a direction baseline. Its [estimator](https://github.com/hysts/pytorch_mpiigaze_demo/blob/main/ptgaze/gaze_estimator.py) normalizes the face or eye crops using head pose and camera parameters, then transforms the predicted gaze vector back into camera coordinates. Compare angular error on shots with known camera geometry and targets.

Both repositories publish MIT-licensed code. Check the terms for the exact checkpoint, backbone and any evaluation data before incorporating or publishing them. Run the comparison offline on the same held-out footage with identical subject assignments. Record endpoint error, false face hits, coverage and processing time. Use the results to decide whether a model improves the current estimator enough to justify its runtime cost.
