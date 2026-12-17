# Slim OpenCV.js whitelist for AR surface tracking + ArUco marker trigger.
# Build: build_js.py --build_wasm --disable_single_file --config <this file>
#
# Only bindings used by common/js/tracking/*.js are exported.
# objdetect/aruco is used only in placement.mode === 'marker' and on marker.html.
# Core value types (Mat, Point, Size, Scalar, TermCriteria, KeyPoint, DMatch,
# KeyPointVector, DMatchVectorVector) are registered unconditionally in
# modules/js/src/core_bindings.cpp and do not need to be listed here.

core = {
    '': [
        'gemm',
    ],
    'Algorithm': [],
}

imgproc = {
    '': [
        'circle',
        'cvtColor',
        'goodFeaturesToTrack',
    ],
}

objdetect = {
    '': [
        'getPredefinedDictionary',
    ],
    'aruco_Dictionary': [
        'Dictionary',
        'getDistanceToId',
        'generateImageMarker',
        'getByteListFromBits',
        'getBitsFromByteList',
    ],
    'aruco_DetectorParameters': [
        'DetectorParameters',
    ],
    'aruco_RefineParameters': [
        'RefineParameters',
    ],
    'aruco_ArucoDetector': [
        'ArucoDetector',
        'detectMarkers',
        'refineDetectedMarkers',
        'setDictionary',
        'setDetectorParameters',
        'setRefineParameters',
    ],
}

video = {
    '': [
        'calcOpticalFlowPyrLK',
    ],
}

calib3d = {
    '': [
        'findHomography',
    ],
}

features2d = {
    '': [],
    'Feature2D': [
        'detect',
        'compute',
        'detectAndCompute',
        'descriptorSize',
        'descriptorType',
        'defaultNorm',
        'empty',
        'getDefaultName',
    ],
    'DescriptorMatcher': [
        'add',
        'clear',
        'empty',
        'isMaskSupported',
        'train',
        'match',
        'knnMatch',
        'radiusMatch',
        'clone',
        'create',
    ],
    'BFMatcher': [
        'BFMatcher',
        'isMaskSupported',
        'create',
    ],
    'ORB': [
        'create',
        'setMaxFeatures',
        'setScaleFactor',
        'setNLevels',
        'setEdgeThreshold',
        'setFastThreshold',
        'setFirstLevel',
        'setWTA_K',
        'setScoreType',
        'setPatchSize',
        'getFastThreshold',
        'getDefaultName',
    ],
}

white_list = makeWhiteList([core, imgproc, objdetect, video, calib3d, features2d])
