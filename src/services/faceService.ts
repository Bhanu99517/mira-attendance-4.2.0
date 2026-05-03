// src/services/faceService.ts
import * as faceapi from 'face-api.js';

let modelsLoaded = false;

export const loadFaceModels = async (): Promise<void> => {
    if (modelsLoaded) return;
    const MODEL_URL = '/models';
    await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
    ]);
    modelsLoaded = true;
};

type FaceInput = HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;

const getDescriptor = async (input: FaceInput): Promise<Float32Array | null> => {
    const detection = await faceapi
        .detectSingleFace(input)
        .withFaceLandmarks()
        .withFaceDescriptor();
    return detection?.descriptor ?? null;
};

export interface FaceVerifyResult {
    isMatch: boolean;
    distance: number;
    reason: string;
}

export const verifyFace = async (
    referenceImageUrl: string,
    liveInput: HTMLVideoElement | HTMLCanvasElement
): Promise<FaceVerifyResult> => {
    await loadFaceModels();

    const refImg = new Image();
    refImg.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
        refImg.onload = () => resolve();
        refImg.onerror = () => reject(new Error('Could not load reference image'));
        refImg.src = referenceImageUrl;
    });

    const refDesc = await getDescriptor(refImg);
    if (!refDesc) return {
        isMatch: false, distance: 1,
        reason: 'No face found in the registered photo. Please re-register.'
    };

    const liveDesc = await getDescriptor(liveInput);
    if (!liveDesc) return {
        isMatch: false, distance: 1,
        reason: 'No face detected. Look directly at the camera.'
    };

    const THRESHOLD = 0.55; // stricter than default 0.6
    const distance = faceapi.euclideanDistance(refDesc, liveDesc);
    const isMatch = distance < THRESHOLD;

    return {
        isMatch, distance,
        reason: isMatch
            ? `Verified (score: ${distance.toFixed(2)})`
            : `Face does not match (score: ${distance.toFixed(2)}, limit: ${THRESHOLD})`,
    };
};