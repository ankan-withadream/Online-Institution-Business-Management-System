import { supabaseAdmin } from '../config/supabase.js';
import { getDownloadUrl } from '../utils/r2.js';
import crypto from 'crypto';
import { resolveStudentPhotoDataUrl } from './students.controller.js';
import { applyListQuery, parseListParams, respondList } from '../utils/listQuery.js';

const generateCertCode = () => `CERT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

export const create = async (req, res) => {
  try {
    const { studentId, courseId, issueDate, fileUrl } = req.body;

    // Resolve user_id once for photo lookup
    const { data: studentRow } = await supabaseAdmin
      .from('students')
      .select('user_id')
      .eq('id', studentId)
      .single();
    const userId = studentRow?.user_id;

    // Check if certificate already exists
    const { data: existingCert, error: fetchError } = await supabaseAdmin
      .from('certificates')
      .select('*')
      .eq('student_id', studentId)
      .eq('course_id', courseId)
      .single();

    if (fetchError && fetchError.code !== 'PGRST116') {
      throw fetchError;
    }

    if (existingCert) {
      const photoUrl = await resolveStudentPhotoDataUrl(userId);
      return res.status(200).json({ ...existingCert, isExisting: true, photoUrl });
    }

    // Generate unique certificate number
    const year = new Date().getFullYear();
    const { count } = await supabaseAdmin
      .from('certificates')
      .select('*', { count: 'exact', head: true });

    const certNumber = `CERT-${year}-${String((count || 0) + 1).padStart(4, '0')}`;

    const { data, error } = await supabaseAdmin.from('certificates').insert({
      student_id: studentId,
      course_id: courseId,
      certificate_number: certNumber,
      issue_date: issueDate || new Date().toISOString().split('T')[0],
      file_url: fileUrl || null,
      verification_code: generateCertCode(),
      created_by: req.user.id,
    }).select().single();

    if (error) throw error;
    const photoUrl = await resolveStudentPhotoDataUrl(userId);
    res.status(201).json({ ...data, isExisting: false, photoUrl });
  } catch (err) {
    console.error('Create certificate error:', err);
    res.status(500).json({ error: 'Failed to create certificate' });
  }
};

export const getByStudent = async (req, res) => {
  try {
    if (req.user.role === 'student') {
      const { data: student } = await supabaseAdmin
        .from('students')
        .select('id')
        .eq('user_id', req.user.id)
        .single();

      if (!student || student.id !== req.params.studentId) {
        return res.status(403).json({ error: 'Access denied' });
      }
    }

    const listOpts = {
      sortable: ['issue_date', 'created_at'],
      searchable: ['certificate_number'],
      filterable: [],
    };

    let query = supabaseAdmin
      .from('certificates')
      .select('*, courses(name), students(serial_number, registration_number)', { count: 'exact' })
      .eq('student_id', req.params.studentId);

    ({ query } = await applyListQuery(query, req, listOpts));
    if (!req.query.sort) query = query.order('created_at', { ascending: false });

    const result = await query;
    const params = parseListParams(req, listOpts);
    respondList(res, result, params);
  } catch (err) {
    console.error('Get certificates error:', err);
    res.status(500).json({ error: 'Failed to fetch certificates' });
  }
};

export const getAll = async (req, res) => {
  try {
    const listOpts = {
      sortable: ['issue_date', 'created_at'],
      searchable: ['certificate_number', 'students.users.full_name', 'courses.name'],
      filterable: ['course_id'],
      // nested columns -> FK the *containing* table uses to reference the child
      nestedFk: {
        students: 'student_id',
        'students.users': 'user_id',
        courses: 'course_id',
      },
    };

    let query = supabaseAdmin
      .from('certificates')
      .select(
        '*, students(student_id_number, users(full_name)), courses(name)',
        { count: 'exact' }
      );

    ({ query } = await applyListQuery(query, req, listOpts));
    if (!req.query.sort) query = query.order('created_at', { ascending: false });

    const result = await query;
    const params = parseListParams(req, listOpts);
    respondList(res, result, params);
  } catch (err) {
    console.error('Get all certificates error:', err);
    res.status(500).json({ error: 'Failed to fetch certificates' });
  }
};

export const verify = async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('certificates')
      .select('*, students(student_id_number, user_id, users(full_name)), courses(name)')
      .eq('certificate_number', req.params.code)
      .single();

    if (error || !data) return res.status(404).json({ error: 'Certificate not found' });

    const photoUrl = await resolveStudentPhotoDataUrl(data.students?.user_id);

    res.json({
      verified: true,
      certificateNumber: data.certificate_number,
      studentName: data.students?.users?.full_name,
      studentId: data.students?.student_id_number,
      course: data.courses?.name,
      issueDate: data.issue_date,
      photoUrl,
    });
  } catch (err) {
    console.error('Verify certificate error:', err);
    res.status(500).json({ error: 'Verification failed' });
  }
};

export const download = async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('certificates')
      .select('file_url, student_id')
      .eq('id', req.params.id)
      .single();

    if (error || !data) return res.status(404).json({ error: 'Certificate not found' });

    // Ownership check for students
    if (req.user.role === 'student') {
      const { data: student } = await supabaseAdmin
        .from('students')
        .select('id')
        .eq('user_id', req.user.id)
        .single();

      if (!student || student.id !== data.student_id) {
        return res.status(403).json({ error: 'Access denied' });
      }
    }

    if (!data.file_url) {
      return res.status(404).json({ error: 'Certificate file not available' });
    }

    const downloadUrl = await getDownloadUrl({
      key: data.file_url,
      expiresIn: 300,
      downloadName: 'certificate.pdf',
    });

    res.json({ downloadUrl });
  } catch (err) {
    console.error('Download certificate error:', err);
    res.status(500).json({ error: 'Failed to generate download link' });
  }
};
