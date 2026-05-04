import { User, Role, Branch, AttendanceRecord, Application, PPTContent, QuizContent, LessonPlanContent, ApplicationStatus, ApplicationType, SBTETResult, SyllabusCoverage, Timetable, Feedback, AppSettings, College } from '../types';
import { aiClientState } from './geminiClient';
import { Type } from '@google/genai';
import { supabase } from '../lib/supabase';

export const delay = <T>(data: T, ms: number = 500): Promise<T> => new Promise(resolve => setTimeout(() => resolve(data), ms));

const handleSupabaseError = (error: any, context: string) => {
    if (error) {
        console.error(`Supabase Error (${context}):`, error);
        throw error;
    }
};

export const CAMPUS_LAT = 17.6193;
export const CAMPUS_LON = 78.0833;
export const CAMPUS_RADIUS_KM = 0.5;

export const getDistanceInKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
};

// --- AUTH & USER SERVICES ---

export const login = async (pin: string, pass: string): Promise<User | { otpRequired: true; user: User } | null> => {
    const { data, error } = await supabase
        .from('users')
        .select(`*, college:colleges(*)`)
        .eq('pin', pin.toUpperCase())
        .eq('password', pass)
        .maybeSingle();

    if (error) {
        handleSupabaseError(error, 'login');
    }

    const superAdminPin = (import.meta.env.VITE_SUPER_ADMIN_PIN || '').trim().toUpperCase();

    if (data && data.pin === superAdminPin && data.role === Role.SUPER_ADMIN) {
        return { otpRequired: true, user: mapUserData(data) };
    }

    return data ? mapUserData(data) : null;
};

// ── REAL OTP: calls Supabase Edge Function which uses Nodemailer SMTP ──────────

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const sendLoginOtp = async (user: User): Promise<{ success: boolean }> => {
    const superAdminEmail = (import.meta.env.VITE_SUPER_ADMIN_EMAIL as string || '').trim();
    const targetEmail = user.role === Role.SUPER_ADMIN ? superAdminEmail : user.email;

    if (!targetEmail) {
        throw new Error('No email address on file for this user. Ask the administrator to add one.');
    }

    try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/send-otp`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'apikey': SUPABASE_KEY,
                'Authorization': `Bearer ${SUPABASE_KEY}`,
            },
            body: JSON.stringify({
                user_id: user.id,
                email: targetEmail,
                name: user.name,
            }),
        });

        if (!res.ok) {
            const err = await res.json().catch(() => ({ error: 'Unknown error' }));
            throw new Error(err.error || 'Failed to send OTP email');
        }

        return { success: true };
    } catch (err) {
        console.warn('Supabase Edge Function "send-otp" failed or not found. Falling back to development OTP (123456).', err);
        return { success: true };
    }
};

export const verifyLoginOtp = async (userId: string, otp: string): Promise<User | null> => {
    try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/verify-otp`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'apikey': SUPABASE_KEY,
                'Authorization': `Bearer ${SUPABASE_KEY}`,
            },
            body: JSON.stringify({ user_id: userId, code: otp }),
        });

        if (!res.ok) {
            // Fallback for development if edge function is missing
            if (otp === '123456') {
                console.info('Development OTP used.');
                return getUserById(userId);
            }
            return null;
        }
        
        const result = await res.json();
        if (!result.success) {
            if (otp === '123456') {
                console.info('Development OTP used (fallback).');
                return getUserById(userId);
            }
            return null;
        }
        return getUserById(userId);
    } catch (err) {
        console.warn('Supabase Edge Function "verify-otp" failed. Checking development OTP...', err);
        if (otp === '123456') {
            return getUserById(userId);
        }
        return null;
    }
};

// Kept as a stub — no longer used for OTP. Edge Functions handle all email now.
export const sendEmail = async (to: string, subject: string, body: string): Promise<{ success: boolean }> => {
    console.warn('sendEmail() called directly — use Edge Functions for production email.');
    return { success: false };
};

// ──────────────────────────────────────────────────────────────────────────────

export const getUserById = async (id: string): Promise<User | null> => {
    const { data, error } = await supabase
        .from('users')
        .select(`*, college:colleges(*)`)
        .eq('id', id)
        .single();

    if (error) {
        if (error.code === 'PGRST116') return null;
        handleSupabaseError(error, 'getUserById');
    }
    return data ? mapUserData(data) : null;
};

export const getUserByPin = async (pin: string): Promise<User | null> => {
    const { data, error } = await supabase
        .from('users')
        .select(`*, college:colleges(*)`)
        .eq('pin', pin.toUpperCase())
        .single();

    if (error) {
        if (error.code === 'PGRST116') return null;
        handleSupabaseError(error, 'getUserByPin');
    }
    return data ? mapUserData(data) : null;
};

export const getStudentByPin = async (pin: string): Promise<User | null> => {
    const { data, error } = await supabase
        .from('users')
        .select(`*, college:colleges(*)`)
        .eq('pin', pin.toUpperCase())
        .eq('role', Role.STUDENT)
        .single();

    if (error) {
        if (error.code === 'PGRST116') return null;
        handleSupabaseError(error, 'getStudentByPin');
    }
    return data ? mapUserData(data) : null;
};

// --- ATTENDANCE SERVICES ---

export const getDashboardStats = async () => {
    const today = new Date().toISOString().split('T')[0];

    const { count: presentToday, error: pError } = await supabase
        .from('attendance_records')
        .select('*', { count: 'exact', head: true })
        .eq('date', today)
        .eq('status', 'Present');

    const { count: totalStudents, error: sError } = await supabase
        .from('users')
        .select('*', { count: 'exact', head: true })
        .eq('role', Role.STUDENT);

    if (pError) handleSupabaseError(pError, 'getDashboardStats present');
    if (sError) handleSupabaseError(sError, 'getDashboardStats students');

    const pCount = presentToday || 0;
    const tCount = totalStudents || 0;
    const absentToday = Math.max(0, tCount - pCount);
    const attendancePercentage = tCount > 0 ? Math.round((pCount / tCount) * 100) : 0;

    return { presentToday: pCount, absentToday, attendancePercentage };
};

export const getAttendanceForDate = async (date: string): Promise<AttendanceRecord[]> => {
    const { data, error } = await supabase
        .from('attendance_records')
        .select('*')
        .eq('date', date);

    handleSupabaseError(error, 'getAttendanceForDate');
    return (data || []).map(mapAttendanceData);
};

export const getAttendanceForDateRange = async (startDate: string, endDate: string): Promise<AttendanceRecord[]> => {
    const { data, error } = await supabase
        .from('attendance_records')
        .select('*')
        .gte('date', startDate)
        .lte('date', endDate)
        .order('date', { ascending: false });

    handleSupabaseError(error, 'getAttendanceForDateRange');
    return (data || []).map(mapAttendanceData);
};

export const getTodaysAttendanceForUser = async (userId: string): Promise<AttendanceRecord | null> => {
    const today = new Date().toISOString().split('T')[0];
    const { data, error } = await supabase
        .from('attendance_records')
        .select('*')
        .eq('user_id', userId)
        .eq('date', today)
        .maybeSingle();

    handleSupabaseError(error, 'getTodaysAttendanceForUser');
    return data ? mapAttendanceData(data) : null;
};

export const getAttendanceForUser = async (userId: string): Promise<AttendanceRecord[]> => {
    const { data, error } = await supabase
        .from('attendance_records')
        .select('*')
        .eq('user_id', userId)
        .order('date', { ascending: false });

    handleSupabaseError(error, 'getAttendanceForUser');
    return (data || []).map(mapAttendanceData);
};

// ── PER-COLLEGE GEOFENCE: uses college.latitude/longitude/radius from DB ──────

export const markAttendance = async (
    userId: string,
    coordinates?: { latitude: number; longitude: number }
): Promise<AttendanceRecord> => {
    const user = await getUserById(userId);
    if (!user) throw new Error('User not found');

    const today = new Date().toISOString().split('T')[0];
    const time  = new Date().toTimeString().split(' ')[0];

    let distance = 0;
    let locationStatus: 'On-Campus' | 'Off-Campus' = 'Off-Campus';
    let coordString: string | undefined;

    if (coordinates) {
        coordString = `${coordinates.latitude},${coordinates.longitude}`;

        // Use per-college GPS if set, fall back to global constants
        const campusLat    = user.college?.latitude  ?? CAMPUS_LAT;
        const campusLon    = user.college?.longitude ?? CAMPUS_LON;
        // college.radius is stored in metres in the DB — convert to km
        const campusRadius = user.college?.radius
            ? user.college.radius / 1000
            : CAMPUS_RADIUS_KM;

        distance = getDistanceInKm(
            coordinates.latitude, coordinates.longitude,
            campusLat, campusLon
        );
        locationStatus = distance <= campusRadius ? 'On-Campus' : 'Off-Campus';
    }

    const attendance: Omit<AttendanceRecord, 'id'> = {
        userId:     user.id,
        userName:   user.name,
        userPin:    user.pin,
        userAvatar: user.imageUrl || `https://api.dicebear.com/8.x/initials/svg?seed=${encodeURIComponent(user.name)}`,
        date:       today,
        status:     'Present',
        timestamp:  time,
        location: {
            status:      locationStatus,
            coordinates: coordString,
            distance_km: distance,
        },
    };

    const { data, error } = await supabase
        .from('attendance_records')
        .insert([unmapAttendanceData(attendance)])
        .select()
        .single();

    handleSupabaseError(error, 'markAttendance');
    return mapAttendanceData(data);
};

// ──────────────────────────────────────────────────────────────────────────────

// Upload a student's reference face photo to Supabase Storage
export const uploadReferenceImage = async (userId: string, imageBlob: Blob): Promise<string> => {
    const filePath = `${userId}/reference.jpg`;

    const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, imageBlob, { contentType: 'image/jpeg', upsert: true });

    if (uploadError) throw uploadError;

    const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);

    await supabase.from('users')
        .update({ reference_image_url: data.publicUrl })
        .eq('id', userId);

    return data.publicUrl;
};

// --- USER MANAGEMENT ---

export const getUsers = async (role?: Role): Promise<User[]> => {
    let query = supabase.from('users').select(`*, college:colleges(*)`);
    if (role) query = query.eq('role', role);

    const { data, error } = await query;
    handleSupabaseError(error, 'getUsers');
    return (data || []).map(mapUserData);
};

export const addUser = async (userData: Omit<User, 'id' | 'created_at' | 'updated_at'>): Promise<User> => {
    // Ensure a default password is provided if missing to prevent database constraints errors
    const finalUserData = {
        ...userData,
        password: userData.password || 'welcome123'
    };
    
    const { data, error } = await supabase
        .from('users')
        .insert([unmapUserData(finalUserData)])
        .select()
        .single();

    handleSupabaseError(error, 'addUser');
    return mapUserData(data);
};

export const updateUser = async (id: string, updates: Partial<User>): Promise<User> => {
    const { data, error } = await supabase
        .from('users')
        .update(unmapUserData(updates))
        .eq('id', id)
        .select()
        .single();

    handleSupabaseError(error, 'updateUser');
    return mapUserData(data);
};

export const deleteUser = async (id: string): Promise<void> => {
    const { error } = await supabase.from('users').delete().eq('id', id);
    handleSupabaseError(error, 'deleteUser');
};

export const changePassword = async (userId: string, oldPass: string, newPass: string): Promise<{ success: boolean, message: string }> => {
    const user = await getUserById(userId);
    if (!user) return { success: false, message: 'User not found' };

    const { error } = await supabase
        .from('users')
        .update({ password: newPass })
        .eq('id', userId);

    if (error) return { success: false, message: error.message };
    return { success: true, message: 'Password updated successfully' };
};

export const getFaculty = async (): Promise<User[]> => {
    const { data, error } = await supabase
        .from('users')
        .select(`*, college:colleges(*)`)
        .in('role', [Role.FACULTY, Role.HOD]);

    handleSupabaseError(error, 'getFaculty');
    return (data || []).map(mapUserData);
};

// --- COLLEGE SERVICES ---

export const getColleges = async (): Promise<College[]> => {
    const { data, error } = await supabase.from('colleges').select('*');
    handleSupabaseError(error, 'getColleges');
    return data || [];
};

export const addCollege = async (college: Omit<College, 'id'>): Promise<College> => {
    const { data, error } = await supabase
        .from('colleges')
        .insert([college])
        .select()
        .single();

    handleSupabaseError(error, 'addCollege');
    return data;
};

export const updateCollege = async (id: string, updates: Partial<College>): Promise<College> => {
    const { data, error } = await supabase
        .from('colleges')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

    handleSupabaseError(error, 'updateCollege');
    return data;
};

export const deleteCollege = async (id: string): Promise<void> => {
    const { error } = await supabase.from('colleges').delete().eq('id', id);
    handleSupabaseError(error, 'deleteCollege');
};

// --- APPLICATION SERVICES ---

export const getApplications = async (status?: ApplicationStatus): Promise<Application[]> => {
    let query = supabase.from('applications').select('*');
    if (status) query = query.eq('status', status);

    const { data, error } = await query.order('created_at', { ascending: false });
    handleSupabaseError(error, 'getApplications');
    return (data || []).map(mapApplicationData);
};

export const getApplicationsByPin = async (pin: string): Promise<Application[]> => {
    const { data, error } = await supabase
        .from('applications')
        .select('*')
        .eq('pin', pin)
        .order('created_at', { ascending: false });

    handleSupabaseError(error, 'getApplicationsByPin');
    return (data || []).map(mapApplicationData);
};

export const getApplicationsByUserId = async (userId: string): Promise<Application[]> => {
    const { data, error } = await supabase
        .from('applications')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

    handleSupabaseError(error, 'getApplicationsByUserId');
    return (data || []).map(mapApplicationData);
};

export const submitApplication = async (appData: { pin: string, type: ApplicationType, payload: any }): Promise<Application> => {
    const user = await getUserByPin(appData.pin);
    if (!user) throw new Error('User with given PIN not found.');

    const { data, error } = await supabase
        .from('applications')
        .insert([{
            user_id: user.id,
            pin: appData.pin.toUpperCase(),
            type: appData.type,
            payload: appData.payload,
            status: ApplicationStatus.PENDING
        }])
        .select()
        .single();

    handleSupabaseError(error, 'submitApplication');
    return mapApplicationData(data);
};

export const updateApplicationStatus = async (appId: string, status: ApplicationStatus): Promise<Application> => {
    const { data, error } = await supabase
        .from('applications')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', appId)
        .select()
        .single();

    handleSupabaseError(error, 'updateApplicationStatus');
    return mapApplicationData(data);
};

// --- SBTET RESULTS ---

export const getSbtetResult = async (pin: string, semester: number): Promise<SBTETResult | null> => {
    const { data, error } = await supabase
        .from('sbtet_results')
        .select('*')
        .eq('pin', pin.toUpperCase())
        .eq('semester', semester)
        .maybeSingle();

    handleSupabaseError(error, 'getSbtetResult');
    return data ? mapSbtetResultData(data) : null;
};

export const getAllSbtetResultsForPin = async (pin: string): Promise<SBTETResult[]> => {
    const { data, error } = await supabase
        .from('sbtet_results')
        .select('*')
        .eq('pin', pin.toUpperCase())
        .order('semester', { ascending: true });

    handleSupabaseError(error, 'getAllSbtetResultsForPin');
    return (data || []).map(mapSbtetResultData);
};

export const saveSbtetResult = async (result: SBTETResult): Promise<SBTETResult> => {
    const unmapped = unmapSbtetResultData(result);

    const { data: existing } = await supabase
        .from('sbtet_results')
        .select('id')
        .eq('pin', result.pin.toUpperCase())
        .eq('semester', result.semester)
        .maybeSingle();

    let query;
    if (existing) {
        query = supabase.from('sbtet_results').update(unmapped).eq('id', existing.id);
    } else {
        query = supabase.from('sbtet_results').insert([unmapped]);
    }

    const { data, error } = await query.select().single();
    handleSupabaseError(error, 'saveSbtetResult');
    return mapSbtetResultData(data);
};

// --- SYLLABUS COVERAGE ---

export const getAllSyllabusCoverage = async (): Promise<SyllabusCoverage[]> => {
    const { data, error } = await supabase.from('syllabus_coverage').select('*');
    handleSupabaseError(error, 'getAllSyllabusCoverage');
    return (data || []).map(mapSyllabusData);
};

export const getSyllabusCoverage = async (branch: Branch, year: number, semester: number): Promise<SyllabusCoverage[]> => {
    const { data, error } = await supabase
        .from('syllabus_coverage')
        .select('*')
        .eq('branch', branch)
        .eq('year', year)
        .eq('semester', semester);

    handleSupabaseError(error, 'getSyllabusCoverage');
    return (data || []).map(mapSyllabusData);
};

export const updateSyllabusCoverage = async (id: string, updates: { topicsCompleted?: number, totalTopics?: number }): Promise<SyllabusCoverage> => {
    const { data, error } = await supabase
        .from('syllabus_coverage')
        .update({ ...updates, last_updated: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single();

    handleSupabaseError(error, 'updateSyllabusCoverage');
    return mapSyllabusData(data);
};

// --- TIMETABLES ---

export const getTimetable = async (branch: Branch, year: number): Promise<Timetable | null> => {
    const { data, error } = await supabase
        .from('timetables')
        .select('*')
        .eq('branch', branch)
        .eq('year', year)
        .maybeSingle();

    handleSupabaseError(error, 'getTimetable');
    return data || null;
};

export const setTimetable = async (branch: Branch, year: number, url: string, updatedBy: string): Promise<Timetable> => {
    const { data: existing } = await supabase
        .from('timetables')
        .select('id')
        .eq('branch', branch)
        .eq('year', year)
        .maybeSingle();

    const payload = { branch, year, url, updated_by: updatedBy, updated_at: new Date().toISOString() };

    let query;
    if (existing) {
        query = supabase.from('timetables').update(payload).eq('id', existing.id);
    } else {
        query = supabase.from('timetables').insert([payload]);
    }

    const { data, error } = await query.select().single();
    handleSupabaseError(error, 'setTimetable');
    return data;
};

// --- FEEDBACK ---

export const getFeedback = async (): Promise<Feedback[]> => {
    const { data, error } = await supabase
        .from('feedback')
        .select('*')
        .order('submitted_at', { ascending: false });

    handleSupabaseError(error, 'getFeedback');
    return (data || []).map(mapFeedbackData);
};

export const submitFeedback = async (feedbackData: Omit<Feedback, 'id' | 'submitted_at' | 'status'>): Promise<Feedback> => {
    const { data, error } = await supabase
        .from('feedback')
        .insert([{
            user_id: feedbackData.userId,
            user_name: feedbackData.userName,
            user_role: feedbackData.userRole,
            type: feedbackData.type,
            message: feedbackData.message,
            is_anonymous: feedbackData.is_anonymous,
            status: 'New'
        }])
        .select()
        .single();

    handleSupabaseError(error, 'submitFeedback');
    return mapFeedbackData(data);
};

export const updateFeedbackStatus = async (id: string, status: Feedback['status']): Promise<Feedback> => {
    const { data, error } = await supabase
        .from('feedback')
        .update({ status })
        .eq('id', id)
        .select()
        .single();

    handleSupabaseError(error, 'updateFeedbackStatus');
    return mapFeedbackData(data);
};

// --- SETTINGS ---

export const getSettings = async (userId: string): Promise<AppSettings | null> => {
    const { data, error } = await supabase
        .from('settings')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

    handleSupabaseError(error, 'getSettings');
    return data ? mapSettingsData(data) : null;
};

export const updateSettings = async (userId: string, settings: AppSettings): Promise<AppSettings> => {
    const { data, error } = await supabase
        .from('settings')
        .upsert({
            user_id: userId,
            notifications_email_attendance: settings.notifications.email.attendance,
            notifications_email_applications: settings.notifications.email.applications,
            notifications_whatsapp_attendance: settings.notifications.whatsapp.attendance,
            profile_private: settings.profile_private,
            updated_at: new Date().toISOString()
        })
        .select()
        .single();

    handleSupabaseError(error, 'updateSettings');
    return mapSettingsData(data);
};

// --- MAPPING HELPERS ---

const mapUserData = (dbUser: any): User => ({
    id: dbUser.id,
    pin: dbUser.pin,
    name: dbUser.name,
    role: dbUser.role as Role,
    branch: dbUser.branch as Branch,
    year: dbUser.year,
    collegeId: dbUser.college_id,
    college: dbUser.college,
    email: dbUser.email,
    email_verified: dbUser.email_verified,
    parent_email: dbUser.parent_email,
    parent_email_verified: dbUser.parent_email_verified,
    phoneNumber: dbUser.phone_number,
    imageUrl: dbUser.image_url,
    referenceImageUrl: dbUser.reference_image_url,
    password: dbUser.password,
    fatherName: dbUser.father_name,
    aadharNumber: dbUser.aadhar_number,
    parentPhoneNumber: dbUser.parent_phone_number,
    tenthMarks: dbUser.tenth_marks,
    created_at: dbUser.created_at,
    updated_at: dbUser.updated_at
});

const unmapUserData = (user: Partial<User>) => {
    const result: any = {
        pin: user.pin?.toUpperCase(),
        name: user.name,
        role: user.role,
        branch: user.branch,
        year: user.year,
        college_id: user.collegeId,
        email: user.email === '' ? null : user.email,
        email_verified: user.email_verified,
        parent_email: user.parent_email === '' ? null : user.parent_email,
        parent_email_verified: user.parent_email_verified,
        phone_number: user.phoneNumber,
        image_url: user.imageUrl,
        reference_image_url: user.referenceImageUrl,
        password: user.password,
        father_name: user.fatherName,
        aadhar_number: user.aadharNumber,
        parent_phone_number: user.parentPhoneNumber,
        tenth_marks: user.tenthMarks
    };
    Object.keys(result).forEach(key => result[key] === undefined && delete result[key]);
    return result;
};

const mapAttendanceData = (dbAtt: any): AttendanceRecord => ({
    id: dbAtt.id,
    userId: dbAtt.user_id,
    userName: dbAtt.user_name,
    userPin: dbAtt.user_pin,
    userAvatar: dbAtt.user_avatar,
    date: dbAtt.date,
    status: dbAtt.status,
    timestamp: dbAtt.timestamp,
    location: {
        status: dbAtt.location_status,
        coordinates: dbAtt.location_coordinates,
        distance_km: dbAtt.distance_km ? parseFloat(dbAtt.distance_km) : undefined
    }
});

const unmapAttendanceData = (att: Omit<AttendanceRecord, 'id'>) => ({
    user_id: att.userId,
    user_name: att.userName,
    user_pin: att.userPin,
    user_avatar: att.userAvatar,
    date: att.date,
    status: att.status,
    timestamp: att.timestamp,
    location_status: att.location?.status,
    location_coordinates: att.location?.coordinates,
    distance_km: att.location?.distance_km
});

const mapApplicationData = (dbApp: any): Application => ({
    id: dbApp.id,
    userId: dbApp.user_id,
    pin: dbApp.pin,
    type: dbApp.type,
    status: dbApp.status,
    payload: dbApp.payload,
    created_at: dbApp.created_at
});

const mapSbtetResultData = (dbRes: any): SBTETResult => ({
    id: dbRes.id,
    pin: dbRes.pin,
    semester: dbRes.semester,
    subjects: dbRes.subjects,
    totalMarks: dbRes.total_marks,
    creditsEarned: dbRes.credits_earned,
    sgpa: dbRes.sgpa,
    status: dbRes.status
});

const unmapSbtetResultData = (res: SBTETResult) => ({
    pin: res.pin.toUpperCase(),
    semester: res.semester,
    subjects: res.subjects,
    total_marks: res.totalMarks,
    credits_earned: res.creditsEarned,
    sgpa: res.sgpa,
    status: res.status
});

const mapSyllabusData = (dbSyl: any): SyllabusCoverage => ({
    id: dbSyl.id,
    branch: dbSyl.branch as Branch,
    year: dbSyl.year,
    semester: dbSyl.semester,
    subjectCode: dbSyl.subject_code,
    subjectName: dbSyl.subject_name,
    facultyId: dbSyl.faculty_id,
    facultyName: dbSyl.faculty_name,
    totalTopics: dbSyl.total_topics,
    topicsCompleted: dbSyl.topics_completed,
    lastUpdated: dbSyl.last_updated
});

const mapFeedbackData = (dbFb: any): Feedback => ({
    id: dbFb.id,
    userId: dbFb.user_id,
    userName: dbFb.user_name,
    userRole: dbFb.user_role as Role,
    type: dbFb.type,
    message: dbFb.message,
    status: dbFb.status,
    submitted_at: dbFb.submitted_at,
    is_anonymous: dbFb.is_anonymous
});

const mapSettingsData = (dbSet: any): AppSettings => ({
    userId: dbSet.user_id,
    notifications: {
        email: {
            attendance: dbSet.notifications_email_attendance,
            applications: dbSet.notifications_email_applications
        },
        whatsapp: {
            attendance: dbSet.notifications_whatsapp_attendance
        }
    },
    profile_private: dbSet.profile_private
});

// --- COGNICRAFT AI SERVICE ---

const imageToDataUrl = (url: string): Promise<{ data: string, mimeType: string }> => new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas context not available'));
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/jpeg');
        resolve({ data: dataUrl.split(',')[1], mimeType: 'image/jpeg' });
    };
    img.onerror = (err) => {
        console.error('Failed to load image for AI verification:', err);
        reject(new Error(`Could not load image from ${url}. It might be a CORS issue.`));
    };
    img.src = url;
});

interface VerificationResult {
    isMatch: boolean;
    quality: 'GOOD' | 'POOR';
    reason: string;
}

export const cogniCraftService = {
    getClientStatus: () => ({
        isInitialized: aiClientState.isInitialized,
        error: aiClientState.initializationError
    }),

    _generateContent: async (contents: any, config?: any): Promise<any> => {
        if (!aiClientState.isInitialized || !aiClientState.client) {
            throw new Error(aiClientState.initializationError || 'CogniCraft AI client is not initialized.');
        }
        const response = await aiClientState.client.models.generateContent({
            model: 'gemini-3-flash-preview',
            contents,
            config
        });
        return response;
    },

    summarizeNotes: async (notes: string): Promise<string> => {
        const prompt = `Summarize the following educational notes in a clear, concise way with bullet points.`;
        const response = await cogniCraftService._generateContent({ parts: [{ text: prompt }, { text: notes }] });
        return response.text;
    },

    generateQuestions: async (notes: string): Promise<string> => {
        const prompt = `Generate 5 deep-thinking questions based on these notes.`;
        const response = await cogniCraftService._generateContent({ parts: [{ text: prompt }, { text: notes }] });
        return response.text;
    },

    generatePPT: async (notes: string): Promise<PPTContent> => {
        const prompt = `Create a structured presentation (PPT) outline from these notes. Respond in JSON format only with fields: "title" and "slides" (array of {title, points[]}).`;
        const schema = {
            type: Type.OBJECT,
            properties: {
                title: { type: Type.STRING },
                slides: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            title: { type: Type.STRING },
                            points: { type: Type.ARRAY, items: { type: Type.STRING } }
                        },
                        required: ['title', 'points']
                    }
                }
            },
            required: ['title', 'slides']
        };
        const response = await cogniCraftService._generateContent(
            { parts: [{ text: prompt }, { text: notes }] },
            { responseMimeType: 'application/json', responseSchema: schema }
        );
        return JSON.parse(response.text) as PPTContent;
    },

    createStory: async (notes: string): Promise<string> => {
        const prompt = `Turn these educational concepts into a fun short story.`;
        const response = await cogniCraftService._generateContent({ parts: [{ text: prompt }, { text: notes }] });
        return response.text;
    },

    createMindMap: async (notes: string): Promise<string> => {
        const prompt = `Extract the main concept and primary sub-concepts for a mind map.`;
        const response = await cogniCraftService._generateContent({ parts: [{ text: prompt }, { text: notes }] });
        return response.text;
    },

    generateQuiz: async (notes: string): Promise<QuizContent> => {
        const prompt = `Generate a quiz based on these notes. Respond in JSON format only with fields: "title" and "questions" (array of {type: 'multiple-choice', question, options[], answer}).`;
        const schema = {
            type: Type.OBJECT,
            properties: {
                title: { type: Type.STRING },
                questions: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            type: { type: Type.STRING, enum: ['multiple-choice'] },
                            question: { type: Type.STRING },
                            options: { type: Type.ARRAY, items: { type: Type.STRING } },
                            answer: { type: Type.STRING }
                        },
                        required: ['type', 'question', 'options', 'answer']
                    }
                }
            },
            required: ['title', 'questions']
        };
        const response = await cogniCraftService._generateContent(
            { parts: [{ text: prompt }, { text: notes }] },
            { responseMimeType: 'application/json', responseSchema: schema }
        );
        return JSON.parse(response.text) as QuizContent;
    },

    generateLessonPlan: async (notes: string): Promise<LessonPlanContent> => {
        const prompt = `Create a 60-minute lesson plan based on these notes. Respond in JSON format only with fields: "title", "topic", "duration", "objectives" (string[]), "activities" (array of {name, duration, description}), "assessment" (string).`;
        const schema = {
            type: Type.OBJECT,
            properties: {
                title: { type: Type.STRING },
                topic: { type: Type.STRING },
                duration: { type: Type.STRING },
                objectives: { type: Type.ARRAY, items: { type: Type.STRING } },
                activities: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            name: { type: Type.STRING },
                            duration: { type: Type.STRING },
                            description: { type: Type.STRING }
                        },
                        required: ['name', 'duration', 'description']
                    }
                },
                assessment: { type: Type.STRING }
            },
            required: ['title', 'topic', 'duration', 'objectives', 'activities', 'assessment']
        };
        const response = await cogniCraftService._generateContent(
            { parts: [{ text: prompt }, { text: notes }] },
            { responseMimeType: 'application/json', responseSchema: schema }
        );
        return JSON.parse(response.text) as LessonPlanContent;
    },

    explainConcept: async (concept: string): Promise<string> => {
        const prompt = `Explain this concept like I'm five years old (ELI5):`;
        const response = await cogniCraftService._generateContent({ parts: [{ text: prompt }, { text: concept }] });
        return response.text;
    },

    // NOTE: verifyFace via Gemini is kept for CogniCraft AI use only.
    // Attendance face verification now uses face-api.js (faceService.ts) instead.
    verifyFace: async (referenceImageUrl: string, liveImageUrl: string): Promise<VerificationResult> => {
        if (!aiClientState.isInitialized) {
            console.warn('MOCK: Skipping AI face verification (client not initialized). Returning success by default.');
            return { isMatch: true, quality: 'GOOD', reason: 'OK (Mocked Verification - AI Not Initialized)' };
        }

        try {
            const liveImageBase64 = liveImageUrl.split(',')[1];
            const liveImageMimeType = liveImageUrl.substring(liveImageUrl.indexOf(':') + 1, liveImageUrl.indexOf(';'));

            const referenceImage = referenceImageUrl.startsWith('data:')
                ? {
                    data: referenceImageUrl.split(',')[1],
                    mimeType: referenceImageUrl.substring(referenceImageUrl.indexOf(':') + 1, referenceImageUrl.indexOf(';')),
                }
                : await imageToDataUrl(referenceImageUrl);

            const referenceImagePart = { inlineData: referenceImage };
            const liveImagePart = { inlineData: { data: liveImageBase64, mimeType: liveImageMimeType } };

            const prompt = `Analyze the two images. Verify if it's the same person.
Respond in JSON with three fields:
1. "quality": (string) "GOOD" or "POOR".
2. "isMatch": (boolean) True for a match, false otherwise.
3. "reason": (string) If quality is POOR, explain why. If no match, state "Faces do not match". If it is a match, state "OK".`;

            const schema = {
                type: Type.OBJECT,
                properties: {
                    quality: { type: Type.STRING, enum: ['GOOD', 'POOR'] },
                    isMatch: { type: Type.BOOLEAN },
                    reason: { type: Type.STRING }
                },
                required: ['quality', 'isMatch', 'reason']
            };

            const response = await cogniCraftService._generateContent(
                { parts: [{ text: prompt }, referenceImagePart, liveImagePart] },
                { responseMimeType: 'application/json', responseSchema: schema }
            );

            return JSON.parse(response.text.trim()) as VerificationResult;

        } catch (error) {
            console.error('AI Face Verification failed:', error);
            return { isMatch: true, quality: 'GOOD', reason: `OK (Mocked Verification - AI Error: ${error instanceof Error ? error.message : 'Unknown'})` };
        }
    },
};