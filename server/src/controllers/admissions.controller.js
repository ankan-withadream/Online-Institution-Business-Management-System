import { supabaseAdmin } from '../config/supabase.js';
import { generateStudentId, generateRegistrationNumber, generateSerialNumber } from '../utils/idGenerator.js';
import { sendWelcomeSMS } from '../utils/sms.js';
import { applyListQuery, parseListParams, respondList } from '../utils/listQuery.js';

export const create = async (req, res) => {
  try {
    const body = req.body;
    const { data, error } = await supabaseAdmin.from('admissions').insert({
      course_id: body.courseId,
      session_id: body.sessionId || null,
      franchise_id: body.franchiseId || null,
      full_name: body.fullName,
      father_name: body.fatherName || null,
      mother_name: body.motherName || null,
      email: body.email,
      initial_password: body.password,
      phone: body.phone,
      date_of_birth: body.dateOfBirth,
      gender: body.gender,
      address: body.address,
      city: body.city,
      state: body.state,
      pincode: body.pincode,
      status: 'pending',
    }).select().single();

    if (error) throw error;
    res.status(201).json({ message: 'Admission application submitted', admission: data });
  } catch (err) {
    console.error('Create admission error:', err);
    res.status(500).json({ error: 'Failed to submit admission' });
  }
};

export const getAll = async (req, res) => {
  try {
    const listOpts = {
      sortable: ['full_name', 'email', 'created_at', 'status'],
      searchable: ['full_name', 'email', 'phone', 'father_name', 'mother_name'],
      filterable: ['status', 'course_id', 'franchise_id'],
    };

    let query = supabaseAdmin
      .from('admissions')
      .select('*, courses(name), sessions(session_type, start_date, end_date)', { count: 'exact' });

    // Backward-compatible direct status filter
    if (req.query.status) {
      query = query.eq('status', req.query.status);
    }

    ({ query } = await applyListQuery(query, req, listOpts));
    if (!req.query.sort) query = query.order('created_at', { ascending: false });

    const result = await query;
    const params = parseListParams(req, listOpts);
    respondList(res, result, params);
  } catch (err) {
    console.error('Get admissions error:', err);
    res.status(500).json({ error: 'Failed to fetch admissions' });
  }
};

export const getById = async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('admissions')
      .select('*, courses(name)')
      .eq('id', req.params.id)
      .single();

    if (error || !data) return res.status(404).json({ error: 'Admission not found' });
    res.json(data);
  } catch (err) {
    console.error('Get admission error:', err);
    res.status(500).json({ error: 'Failed to fetch admission' });
  }
};

export const update = async (req, res) => {
  try {
    const { fullName, fatherName, motherName, email, phone,
            dateOfBirth, gender, address, city, state, pincode,
            courseId, sessionId, franchiseId } = req.body;

    const updates = {};
    if (fullName !== undefined) updates.full_name = fullName;
    if (fatherName !== undefined) updates.father_name = fatherName || null;
    if (motherName !== undefined) updates.mother_name = motherName || null;
    if (email !== undefined) updates.email = email;
    if (phone !== undefined) updates.phone = phone;
    if (dateOfBirth !== undefined) updates.date_of_birth = dateOfBirth;
    if (gender !== undefined) updates.gender = gender;
    if (address !== undefined) updates.address = address;
    if (city !== undefined) updates.city = city || null;
    if (state !== undefined) updates.state = state || null;
    if (pincode !== undefined) updates.pincode = pincode || null;
    if (courseId !== undefined) updates.course_id = courseId;
    if (sessionId !== undefined || sessionId !== null) updates.session_id = sessionId;
    if (franchiseId !== undefined || franchiseId !== null) updates.franchise_id = franchiseId;
    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('admissions')
      .update(updates)
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Admission not found' });

    // If the admission was approved (has a user_id), sync the linked
    // student and user records with the updated fields.
    if (data.user_id) {
      const studentUpdates = {};
      if (fatherName !== undefined) studentUpdates.father_name = fatherName || null;
      if (motherName !== undefined) studentUpdates.mother_name = motherName || null;
      if (phone !== undefined) studentUpdates.phone = phone;
      if (dateOfBirth !== undefined) studentUpdates.date_of_birth = dateOfBirth;
      if (gender !== undefined) studentUpdates.gender = gender;
      if (address !== undefined) studentUpdates.address = address;
      if (city !== undefined) studentUpdates.city = city || null;
      if (state !== undefined) studentUpdates.state = state || null;
      if (pincode !== undefined) studentUpdates.pincode = pincode || null;
      if (courseId !== undefined) studentUpdates.course_id = courseId;
      if (sessionId !== undefined) studentUpdates.session_id = sessionId;
      if (franchiseId !== undefined) studentUpdates.franchise_id = franchiseId;

      if (Object.keys(studentUpdates).length > 0) {
        studentUpdates.updated_at = new Date().toISOString();
        await supabaseAdmin
          .from('students')
          .update(studentUpdates)
          .eq('user_id', data.user_id);
      }

      // Sync user record (email + full_name)
      const userUpdates = {};
      if (fullName !== undefined) userUpdates.full_name = fullName;
      if (email !== undefined) userUpdates.email = email;
      if (Object.keys(userUpdates).length > 0) {
        await supabaseAdmin
          .from('users')
          .update(userUpdates)
          .eq('id', data.user_id);
      }
    }

    res.json({ message: 'Admission updated', admission: data });
  } catch (err) {
    console.error('Update admission error:', err);
    res.status(500).json({ error: 'Failed to update admission' });
  }
};

export const updateStatus = async (req, res) => {
  try {
    const { status, adminRemarks, sessionId } = req.body;

    // Get the admission
    const { data: admission, error: fetchError } = await supabaseAdmin
      .from('admissions')
      .select('*, courses(name)')
      .eq('id', req.params.id)
      .single();

    if (fetchError || !admission) return res.status(404).json({ error: 'Admission not found' });

    // Update admission status
    const { data, error } = await supabaseAdmin
      .from('admissions')
      .update({
        status,
        admin_remarks: adminRemarks,
        reviewed_by: req.user.id,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', req.params.id)
      .select()
      .single();

    if (error) throw error;

    // If approved, create a user account and student record
    if (status === 'approved') {
      const finalPassword = admission.initial_password || `Edu@${Date.now().toString(36)}`;

      // Create auth user
      const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
        email: admission.email,
        password: finalPassword,
        email_confirm: true,
      });

      if (authError) {
        // Rollback admission status to pending if user creation fails
        await supabaseAdmin.from('admissions').update({ status: 'pending' }).eq('id', req.params.id);
        return res.status(400).json({ error: `Failed to create user account: ${authError.message}` });
      }

      if (authData?.user) {
        // Get student role ID
        const { data: roleData } = await supabaseAdmin
          .from('roles')
          .select('id')
          .eq('name', 'student')
          .single();

        // Create user record
        await supabaseAdmin.from('users').insert({
          id: authData.user.id,
          email: admission.email,
          full_name: admission.full_name,
          role_id: roleData.id,
        });

        // Create student record
        const studentIdNumber = await generateStudentId();
        const registrationNumber = await generateRegistrationNumber();
        const serialNumber = await generateSerialNumber();
        await supabaseAdmin.from('students').insert({
          user_id: authData.user.id,
          student_id_number: studentIdNumber,
          registration_number: registrationNumber,
          serial_number: serialNumber,
          course_id: admission.course_id,
          session_id: sessionId || admission.session_id || null,
          franchise_id: admission.franchise_id,
          father_name: admission.father_name,
          mother_name: admission.mother_name,
          date_of_birth: admission.date_of_birth,
          gender: admission.gender,
          phone: admission.phone,
          address: admission.address,
          city: admission.city,
          state: admission.state,
          pincode: admission.pincode,
          enrollment_date: new Date().toISOString().split('T')[0],
          status: 'active',
        });

        // Update the admission with the generated user_id
        await supabaseAdmin.from('admissions').update({ user_id: authData.user.id }).eq('id', req.params.id);

        // Send welcome SMS (fire-and-forget)
        sendWelcomeSMS(admission.full_name, studentIdNumber, admission.phone, admission.courses?.name || admission.course_id)
          .then((result) => {
            if (result?.error) console.error('Welcome SMS failed:', result.error);
            else console.log('Welcome SMS sent:', result);
          })
          .catch((err) => console.error('Welcome SMS error:', err));
      }
    }

    res.json({ message: `Admission ${status}`, admission: data });
  } catch (err) {
    console.error('Update admission status error:', err);
    res.status(500).json({ error: 'Failed to update admission status' });
  }
};

export const getByFranchise = async (req, res) => {
  try {
    const { franchiseId } = req.params;

    // Ownership check for franchise users
    if (req.user.role === 'franchise') {
      const { data: franchise } = await supabaseAdmin
        .from('franchises')
        .select('id')
        .eq('user_id', req.user.id)
        .single();

      if (!franchise || franchise.id !== franchiseId) {
        return res.status(403).json({ error: 'Access denied' });
      }
    }

    const listOpts = {
      sortable: ['full_name', 'email', 'created_at', 'status'],
      searchable: ['full_name', 'email', 'phone'],
      filterable: ['status', 'course_id'],
    };

    let query = supabaseAdmin
      .from('admissions')
      .select('*, courses(name)', { count: 'exact' })
      .eq('franchise_id', franchiseId);

    ({ query } = await applyListQuery(query, req, listOpts));
    if (!req.query.sort) query = query.order('created_at', { ascending: false });

    const result = await query;
    const params = parseListParams(req, listOpts);
    respondList(res, result, params);
  } catch (err) {
    console.error('Get franchise admissions error:', err);
    res.status(500).json({ error: 'Failed to fetch franchise admissions' });
  }
};

export const bulkCreate = async (req, res) => {
  try {
    const { admissions, franchiseId } = req.body;

    if (!admissions || admissions.length === 0) {
      return res.status(400).json({ error: 'No admissions provided' });
    }

    const records = admissions.map(a => ({
      course_id: a.courseId,
      session_id: a.sessionId || null,
      franchise_id: franchiseId || null,
      full_name: a.fullName,
      father_name: a.fatherName || null,
      mother_name: a.motherName || null,
      email: a.email,
      initial_password: a.password || null,
      phone: a.phone,
      date_of_birth: a.dateOfBirth,
      gender: a.gender,
      address: a.address,
      city: a.city,
      state: a.state,
      pincode: a.pincode,
      status: 'pending',
    }));

    const { data, error } = await supabaseAdmin.from('admissions').insert(records).select();
    if (error) throw error;
    res.status(201).json({ message: `${data.length} admissions created`, admissions: data });
  } catch (err) {
    console.error('Bulk create admissions error:', err);
    res.status(500).json({ error: 'Failed to create bulk admissions' });
  }
};
