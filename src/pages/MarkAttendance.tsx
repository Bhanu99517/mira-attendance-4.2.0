import React, { useState, useEffect, useRef } from 'react';
import { User } from '../types';
import {
    getStudentByPin,
    getDistanceInKm,
    CAMPUS_LAT,
    CAMPUS_LON,
    CAMPUS_RADIUS_KM,
    markAttendance as apiMarkAttendance,
} from '../services/services';
import { loadFaceModels, verifyFace } from '../services/faceService';

export default function MarkAttendance() {
    const [pin, setPin] = useState('');
    const [student, setStudent] = useState<User | null>(null);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [modelsReady, setModelsReady] = useState(false);
    const [captured, setCaptured] = useState(false);
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);

    // Preload face-api models as soon as component mounts
    useEffect(() => {
        loadFaceModels()
            .then(() => setModelsReady(true))
            .catch(err => setError('Failed to load face recognition models: ' + err.message));
    }, []);

    // Start camera
    useEffect(() => {
        let stream: MediaStream | null = null;
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } })
            .then(s => {
                stream = s;
                if (videoRef.current) videoRef.current.srcObject = s;
            })
            .catch(err => {
                if (err.name === 'NotAllowedError') setError('Camera access denied. Please allow camera in browser settings.');
                else if (err.name === 'NotFoundError') setError('No camera found on this device.');
                else setError('Could not access camera: ' + err.message);
            });

        return () => {
            stream?.getTracks().forEach(t => t.stop());
        };
    }, []);

    const loadStudent = async () => {
        if (!pin.trim()) return;
        setError('');
        setStudent(null);
        setCaptured(false);
        const data = await getStudentByPin(pin.trim());
        if (!data) setError('No student found with PIN: ' + pin);
        else setStudent(data);
    };

    const capture = () => {
        const video  = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas) return;
        canvas.width  = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d')?.drawImage(video, 0, 0);
        setCaptured(true);
        setError('');
    };

    const mark = async () => {
        if (!student || !captured) return;
        setError('');
        setLoading(true);

        // ── Step 1: Geolocation ───────────────────────────────────────
        setStatus('Getting your location…');
        let coordinates: { latitude: number; longitude: number } | undefined;

        try {
            const position = await new Promise<GeolocationPosition>((resolve, reject) =>
                navigator.geolocation.getCurrentPosition(resolve, reject, {
                    enableHighAccuracy: true,
                    timeout: 15000,
                    maximumAge: 0,
                })
            );
            coordinates = {
                latitude:  position.coords.latitude,
                longitude: position.coords.longitude,
            };

            // Per-college radius (metres in DB → km)
            const campusLat    = student.college?.latitude  ?? CAMPUS_LAT;
            const campusLon    = student.college?.longitude ?? CAMPUS_LON;
            const campusRadius = student.college?.radius
                ? student.college.radius / 1000
                : CAMPUS_RADIUS_KM;

            const distance = getDistanceInKm(
                coordinates.latitude, coordinates.longitude,
                campusLat, campusLon
            );

            if (distance > campusRadius) {
                const metersAway = Math.round(distance * 1000);
                const allowed    = Math.round(campusRadius * 1000);
                const name       = student.college?.name ?? 'campus';
                const proceed    = window.confirm(
                    `You are ${metersAway}m from ${name}.\n` +
                    `Allowed radius: ${allowed}m.\n\n` +
                    `Mark attendance anyway?`
                );
                if (!proceed) { setLoading(false); setStatus(''); return; }
            }
        } catch (e) {
            const gErr = e as GeolocationPositionError;
            if (gErr?.code === gErr?.PERMISSION_DENIED)
                setError('Location access denied. Please allow location and try again.');
            else if (gErr?.code === gErr?.TIMEOUT)
                setError('Location request timed out. Check your connection and try again.');
            else
                setError('Could not get location. Attendance cannot be marked without it.');
            setLoading(false);
            setStatus('');
            return;
        }

        // ── Step 2: Face verification ─────────────────────────────────
        setStatus('Verifying face…');

        if (!student.referenceImageUrl) {
            setError('This student has no registered face photo. Ask admin to register their face first.');
            setLoading(false);
            setStatus('');
            return;
        }

        if (!modelsReady) {
            setError('Face recognition is still loading. Please wait a moment and try again.');
            setLoading(false);
            setStatus('');
            return;
        }

        try {
            const canvas = canvasRef.current!;
            const result = await verifyFace(student.referenceImageUrl, canvas);
            if (!result.isMatch) {
                setError(`Face verification failed: ${result.reason}`);
                setLoading(false);
                setStatus('');
                return;
            }
        } catch (e) {
            setError('Face verification error: ' + (e instanceof Error ? e.message : 'Unknown'));
            setLoading(false);
            setStatus('');
            return;
        }

        // ── Step 3: Write attendance ──────────────────────────────────
        setStatus('Saving attendance…');
        try {
            await apiMarkAttendance(student.id, coordinates);
            setStatus('');
            setError('');
            // Reset form for next student
            setPin('');
            setStudent(null);
            setCaptured(false);
            alert(`Attendance marked successfully for ${student.name}!`);
        } catch (e) {
            setError('Failed to save attendance: ' + (e instanceof Error ? e.message : 'Unknown'));
            setStatus('');
        }

        setLoading(false);
    };

    const inputCls = 'mt-1 block w-full px-3 py-2 border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 rounded-md shadow-sm focus:outline-none focus:ring-primary-500 focus:border-primary-500 text-slate-900 dark:text-white';
    const btnCls   = 'font-semibold py-2 px-4 rounded-lg transition-colors bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed w-full mt-3';

    return (
        <div className="p-6 grid md:grid-cols-2 gap-6 text-slate-900 dark:text-white">
            <div>
                {/* Model loading indicator */}
                {!modelsReady && (
                    <p className="text-xs text-amber-500 mb-3">Loading face recognition models…</p>
                )}

                {/* PIN input */}
                <label className="text-sm font-medium text-slate-700 dark:text-slate-300">Student PIN</label>
                <div className="flex gap-2 mt-1">
                    <input
                        className={inputCls}
                        placeholder="e.g. STU-001"
                        value={pin}
                        onChange={e => setPin(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && loadStudent()}
                    />
                    <button onClick={loadStudent} className="px-4 py-2 bg-primary-600 text-white rounded-md hover:bg-primary-700 font-semibold shrink-0">
                        Load
                    </button>
                </div>

                {/* Student info */}
                {student && (
                    <div className="mt-4 p-3 bg-slate-100 dark:bg-slate-800 rounded-lg flex items-center gap-3">
                        <img
                            src={student.imageUrl || '/icon-192.png'}
                            alt={student.name}
                            className="w-12 h-12 rounded-full object-cover"
                        />
                        <div>
                            <p className="font-semibold">{student.name}</p>
                            <p className="text-sm text-slate-500">{student.pin} · {student.branch} Y{student.year}</p>
                        </div>
                    </div>
                )}

                {/* Camera */}
                <div className="mt-4 relative">
                    <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-full rounded-lg bg-slate-900"
                        style={{ display: captured ? 'none' : 'block' }}
                    />
                    <canvas
                        ref={canvasRef}
                        className="w-full rounded-lg"
                        style={{ display: captured ? 'block' : 'none' }}
                    />
                </div>

                {/* Buttons */}
                {student && !captured && (
                    <button onClick={capture} className={btnCls} disabled={loading}>
                        Capture Photo
                    </button>
                )}
                {student && captured && (
                    <>
                        <button
                            onClick={mark}
                            className={`${btnCls} bg-green-600 hover:bg-green-700`}
                            disabled={loading || !modelsReady}
                        >
                            {loading ? (status || 'Processing…') : 'Mark Attendance'}
                        </button>
                        <button
                            onClick={() => setCaptured(false)}
                            className="w-full mt-2 py-2 text-sm text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                            disabled={loading}
                        >
                            Retake photo
                        </button>
                    </>
                )}

                {/* Status / Error */}
                {status && !error && (
                    <p className="mt-3 text-sm text-primary-500 animate-pulse">{status}</p>
                )}
                {error && (
                    <p className="mt-3 text-sm text-red-500 bg-red-50 dark:bg-red-900/20 p-2 rounded">{error}</p>
                )}
            </div>

            {/* Captured photo preview */}
            {captured && (
                <div>
                    <h4 className="font-semibold mb-2 text-sm text-slate-600 dark:text-slate-400">Captured photo</h4>
                    <canvas ref={undefined} className="hidden" />
                    {/* Show the canvas that has the capture */}
                    <p className="text-xs text-slate-500">Preview shown in the left panel above.</p>
                </div>
            )}
        </div>
    );
}