-- SQL Schema for CogniCraft Supabase Integration

-- 1. Colleges Table
CREATE TABLE IF NOT EXISTS colleges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    code TEXT UNIQUE NOT NULL,
    location TEXT,
    latitude NUMERIC,
    longitude NUMERIC,
    radius INTEGER, -- in meters
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Users Table
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pin TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'PRINCIPAL', 'HOD', 'FACULTY', 'STAFF', 'STUDENT')),
    branch TEXT, -- CS, EC, EEE, etc.
    year SMALLINT,
    college_id UUID REFERENCES colleges(id) ON DELETE SET NULL,
    email TEXT UNIQUE,
    email_verified BOOLEAN DEFAULT FALSE,
    parent_email TEXT,
    parent_email_verified BOOLEAN DEFAULT FALSE,
    phone_number TEXT,
    image_url TEXT,
    reference_image_url TEXT,
    password TEXT NOT NULL,
    father_name TEXT,
    aadhar_number TEXT,
    parent_phone_number TEXT,
    tenth_marks TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Attendance Records Table
CREATE TABLE IF NOT EXISTS attendance_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    user_name TEXT NOT NULL,
    user_pin TEXT NOT NULL,
    user_avatar TEXT,
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    status TEXT NOT NULL CHECK (status IN ('Present', 'Absent')),
    timestamp TIMETZ,
    location_status TEXT CHECK (location_status IN ('On-Campus', 'Off-Campus')),
    location_coordinates TEXT,
    distance_km NUMERIC,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Applications Table
CREATE TABLE IF NOT EXISTS applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    pin TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('Leave', 'Bonafide', 'TC')),
    status TEXT NOT NULL CHECK (status IN ('Pending', 'Approved', 'Rejected')) DEFAULT 'Pending',
    payload JSONB NOT NULL, -- stores reason, dates, etc.
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. SBTET Results Table
CREATE TABLE IF NOT EXISTS sbtet_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pin TEXT NOT NULL,
    semester SMALLINT NOT NULL,
    subjects JSONB NOT NULL, -- Array of objects: { code, name, internal, external, total, p_f }
    total_marks INTEGER NOT NULL,
    credits_earned INTEGER NOT NULL,
    sgpa NUMERIC NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Pass', 'Fail')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Syllabus Coverage Table
CREATE TABLE IF NOT EXISTS syllabus_coverage (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    branch TEXT NOT NULL,
    year SMALLINT NOT NULL,
    semester SMALLINT NOT NULL,
    subject_code TEXT NOT NULL,
    subject_name TEXT NOT NULL,
    faculty_id UUID REFERENCES users(id) ON DELETE SET NULL,
    faculty_name TEXT NOT NULL,
    total_topics INTEGER NOT NULL DEFAULT 0,
    topics_completed INTEGER NOT NULL DEFAULT 0,
    last_updated TIMESTAMPTZ DEFAULT NOW()
);

-- 7. Timetables Table
CREATE TABLE IF NOT EXISTS timetables (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    branch TEXT NOT NULL,
    year SMALLINT NOT NULL,
    url TEXT NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    updated_by TEXT NOT NULL
);

-- 8. Feedback Table
CREATE TABLE IF NOT EXISTS feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    user_name TEXT NOT NULL,
    user_role TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('Bug', 'Suggestion', 'Compliment')),
    message TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('New', 'In Progress', 'Resolved')) DEFAULT 'New',
    submitted_at TIMESTAMPTZ DEFAULT NOW(),
    is_anonymous BOOLEAN DEFAULT FALSE
);

-- 9. Settings Table
CREATE TABLE IF NOT EXISTS settings (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    notifications_email_attendance BOOLEAN DEFAULT TRUE,
    notifications_email_applications BOOLEAN DEFAULT TRUE,
    notifications_whatsapp_attendance BOOLEAN DEFAULT FALSE,
    profile_private BOOLEAN DEFAULT FALSE,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Storage Buckets (Manual Creation Required in Supabase UI)
-- 1. avatars (Public access recommended for images)
-- 2. timetables (Public access recommended)
-- 3. documents (Private recommended, or public if no sensitive info)

-- Enable RLS (Recommended for production, below are basic examples)
-- ALTER TABLE users ENABLE ROW LEVEL SECURITY;
-- CREATE POLICY "Users can view their own data" ON users FOR SELECT USING (auth.uid() = id);
