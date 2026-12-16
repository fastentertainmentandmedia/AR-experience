# Slim OpenCV.js whitelist for AR surface tracking.
# Build: build_js.py --build_wasm --disable_single_file --config <this file>
#
# Only bindings used by common/js/tracking/*.js are exported.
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

white_list = makeWhiteList([core, imgproc, video, calib3d, features2d])
