import { useState, useEffect } from 'react';
import { QrCode, X, Upload, Plus, Receipt, Trash2, FileText } from 'lucide-react';
import { format } from 'date-fns';
import { PDFViewer, PDFDownloadLink } from '@react-pdf/renderer';
import InvoiceTemplate from '../../components/pdf/InvoiceTemplate';
import api from '../../services/api';
import { useFetch } from '../../hooks/useFetch';
import toast from 'react-hot-toast';
import DataTable from '../../components/ui/DataTable';

const AdminPayments = () => {
  const { data: feePayments, loading: paymentsLoading } = useFetch('/fees');
  // Franchises for modal dropdown — respondList returns an envelope, unwrap it
  const { data: franchisesEnvelope } = useFetch('/franchises');
  const franchises = franchisesEnvelope?.data || [];
  // /courses and /students use respondList → paginated envelope { data, total, page, perPage }
  const { data: coursesEnvelope } = useFetch('/courses/admin/all');
  const { data: studentsEnvelope } = useFetch('/students');
  const courses = coursesEnvelope?.data || [];
  const students = studentsEnvelope?.data || [];
  const [refreshKey, setRefreshKey] = useState(0);

  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [payModalOpen, setPayModalOpen] = useState(false);

  // Pay Modal State
  const [selectedFranchiseId, setSelectedFranchiseId] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [paymentType, setPaymentType] = useState('full');
  const [customAmount, setCustomAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('upi');
  const [transactionId, setTransactionId] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submittingPay, setSubmittingPay] = useState(false);
  const [paymentMode, setPaymentMode] = useState('franchise'); // 'franchise' | 'manual'
  const [rollNumber, setRollNumber] = useState('');
  const [rollNumberStudent, setRollNumberStudent] = useState(null);
  const [rollNumberLoading, setRollNumberLoading] = useState(false);
  const [qrDocument, setQrDocument] = useState(null);
  const [loadingQr, setLoadingQr] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);

  // ── Invoice state ──
  // Two-phase flow: first a config modal for bill items, then a
  // preview modal with PDFViewer.
  const [invoiceConfigOpen, setInvoiceConfigOpen] = useState(false);
  const [invoicePreviewOpen, setInvoicePreviewOpen] = useState(false);
  const [invoiceData, setInvoiceData] = useState(null);
  // items are the bill line-items entered in the config modal
  const [invoiceItems, setInvoiceItems] = useState([
    { particular: 'Admission Fees', amount: '' },
    { particular: 'Registration Fees', amount: '' },
    { particular: 'Course Fees', amount: '' },
    { particular: 'Examination Fees', amount: '' },
  ]);

  const fetchQrCode = async () => {
    setLoadingQr(true);
    try {
      const res = await api.get('/documents/entity/system/00000000-0000-0000-0000-000000000001');
      // Sort to get the latest one if multiple exist, though ideally there's only one
      const qrDocs = res.data?.filter(d => d.document_type === 'payment_qr') || [];
      if (qrDocs.length > 0) {
        setQrDocument(qrDocs[0]);
      } else {
        setQrDocument(null);
      }
    } catch (err) {
      console.error('Failed to fetch QR Code', err);
    } finally {
      setLoadingQr(false);
    }
  };

  useEffect(() => {
    fetchQrCode();
  }, []);

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setSelectedFile(e.target.files[0]);
    }
  };

  const handleUploadQr = async () => {
    if (!selectedFile) {
      toast.error('Please select an image file first.');
      return;
    }

    setUploading(true);
    try {
      // First delete the old QR code if it exists to avoid clutter
      if (qrDocument) {
        try {
          await api.delete(`/documents/${qrDocument.id}`);
        } catch (err) {
          console.error('Failed to delete old QR code', err);
        }
      }

      // Upload the new one
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('entityType', 'system');
      formData.append('entityId', '00000000-0000-0000-0000-000000000001');
      formData.append('documentType', 'payment_qr');

      await api.post('/documents/upload', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      toast.success('Payment QR Code updated successfully');
      setSelectedFile(null);
      await fetchQrCode();
      setQrModalOpen(false);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update QR Code');
    } finally {
      setUploading(false);
    }
  };

  const filteredStudents = selectedFranchiseId ? students?.filter(s => s.franchise_id === selectedFranchiseId) : [];
  const selectedStudent = students?.find(s => s.id === selectedStudentId);
  const studentCourse = selectedStudent ? courses?.find(c => c.id === selectedStudent.course_id) : null;
  const courseFee = studentCourse?.fee || 0;
  // feePayments is a paginated envelope { data, total, page, perPage } from respondList
  const feePaymentsArray = feePayments?.data || [];
  const studentPayments = feePaymentsArray.filter(p => p.student_id === selectedStudentId && p.status === 'completed') || [];
  const totalPaid = studentPayments.reduce((sum, p) => sum + Number(p.paid_amount), 0);
  const totalDue = Math.max(0, courseFee - totalPaid);

  const calculatePayAmount = (courseFee, dueAmount) => {
    switch (paymentType) {
      case 'full': return dueAmount;
      case 'half': return Math.min(dueAmount * 0.5, dueAmount);
      case 'quarter': return Math.min(dueAmount * 0.25, dueAmount);
      case 'custom': return Math.min(Number(customAmount) || 0, dueAmount);
      default: return dueAmount;
    }
  };

  const handlePaySubmit = async () => {
    if (!selectedStudentId) return toast.error('Please select a student');
    if (!transactionId.trim()) return toast.error('Transaction ID is required');

    const payAmount = calculatePayAmount(courseFee, totalDue);
    if (payAmount <= 0) return toast.error('Payment amount must be greater than 0');

    setSubmittingPay(true);
    try {
      await api.post('/fees', {
        studentId: selectedStudentId,
        courseId: selectedStudent.course_id,
        franchiseId: selectedFranchiseId,
        toBePaidAmount: courseFee,
        paidAmount: payAmount,
        dueAmount: totalDue - payAmount,
        paymentMethod,
        transactionId,
        paymentType,
        remarks,
      });
      toast.success('Payment recorded successfully');
      setPayModalOpen(false);

      // Reset form
      setSelectedStudentId('');
      setTransactionId('');
      setRemarks('');
      setCustomAmount('');
      setPaymentType('full');

      setRefreshKey((k) => k + 1);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Payment failed');
    } finally {
      setSubmittingPay(false);
    }
  };

  // Lookup student by roll number (student_id_number)
  const handleRollNumberLookup = async () => {
    const trimmed = rollNumber.trim();
    if (!trimmed) return toast.error('Please enter a roll number');

    setRollNumberLoading(true);
    setRollNumberStudent(null);
    setSelectedStudentId('');
    try {
      const res = await api.get(`/students?studentIdNumber=${encodeURIComponent(trimmed)}`);
      if (res.data && res.data.length > 0) {
        setRollNumberStudent(res.data[0]);
        setSelectedStudentId(res.data[0].id);
        setSelectedFranchiseId(res.data[0].franchise_id);
      } else {
        toast.error('No student found with this roll number');
      }
    } catch (err) {
      toast.error('Failed to look up student');
    } finally {
      setRollNumberLoading(false);
    }
  };

  // ── Invoice handlers ──
  const handleOpenInvoiceConfig = (payment) => {
    // Resolve session info from the locally-fetched students list
    const studentRecord = students?.find(s => s.id === payment.student_id);
    const sessionName = studentRecord?.sessions?.session_type
      ? `${studentRecord.sessions.session_type} (${studentRecord.sessions.start_date || 'TBA'} - ${studentRecord.sessions.end_date || 'TBA'})`
      : 'N/A';

    setInvoiceData({
      studentName: payment.students?.users?.full_name || 'N/A',
      registrationNo: payment.students?.student_id_number || 'N/A',
      courseName: payment.courses?.name || 'N/A',
      sessionName,
      generatedDate: payment.created_at || new Date().toISOString(),
    });
    // Pre-fill items based on payment amounts if available
    setInvoiceItems([
      { particular: 'Admission Fees', amount: '' },
      { particular: 'Registration Fees', amount: '' },
      { particular: 'Examination Fees', amount: '' },
    ]);
    setInvoiceConfigOpen(true);
  };

  const handleInvoiceItemChange = (index, field, value) => {
    setInvoiceItems(prev => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const handleAddInvoiceItem = () => {
    setInvoiceItems(prev => [...prev, { particular: '', amount: '' }]);
  };

  const handleRemoveInvoiceItem = (index) => {
    if (invoiceItems.length <= 1) return;
    setInvoiceItems(prev => prev.filter((_, i) => i !== index));
  };

  const handleInvoiceConfigConfirm = () => {
    const validItems = invoiceItems.filter(
      item => item.particular.trim() && Number(item.amount) > 0
    );
    if (validItems.length === 0) {
      toast.error('Add at least one item with a valid particular and amount');
      return;
    }
    setInvoiceData(prev => ({ ...prev, items: validItems }));
    setInvoiceConfigOpen(false);
    setInvoicePreviewOpen(true);
  };

  const handleCloseInvoice = () => {
    setInvoicePreviewOpen(false);
    setInvoiceConfigOpen(false);
    setInvoiceData(null);
  };

  if (paymentsLoading) return <div className="loading-screen"><div className="spinner" /></div>;

  return (
    <div>
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1>Payments</h1>
          <p style={{ color: '#6b7280', marginTop: '0.25rem' }}>View all fee payments across all franchises</p>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button className="btn btn-secondary" onClick={() => setQrModalOpen(true)} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <QrCode size={18} /> Update QR Code
          </button>
          <button className="btn btn-primary" onClick={() => { setPayModalOpen(true); setPaymentMode('franchise'); setRollNumber(''); setRollNumberStudent(null); }} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Plus size={18} /> Record Payment
          </button>
        </div>
      </div>

      <DataTable
        key={refreshKey}
        resource="fees"
        columns={paymentColumns}
        emptyMessage="No payment records found."
        filters={[
          { source: 'status', label: 'Status', options: [
            { value: 'completed', label: 'Completed' },
            { value: 'pending', label: 'Pending' },
            { value: 'failed', label: 'Failed' },
          ] },
          { source: 'payment_type', label: 'Type', options: [
            { value: 'full', label: 'Full' },
            { value: 'half', label: 'Half' },
            { value: 'quarter', label: 'Quarter' },
            { value: 'custom', label: 'Custom' },
          ] },
        ]}
        rowActions={(p) => (
          <button
            onClick={() => handleOpenInvoiceConfig(p)}
            className="btn-icon"
            title="Generate Invoice"
            style={{ background: 'none', border: 'none', color: '#8b5cf6', cursor: 'pointer', padding: '0.25rem' }}
          >
            <Receipt size={18} />
          </button>
        )}
      />

      {qrModalOpen && (
        <div className="modal-overlay" style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}>
          <div className="modal-content card" style={{ width: '100%', maxWidth: '500px', padding: '2rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 600 }}>Payment QR Code</h2>
              <button onClick={() => { setQrModalOpen(false); setSelectedFile(null); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6b7280' }}>
                <X size={20} />
              </button>
            </div>

            {loadingQr ? (
              <div style={{ textAlign: 'center', padding: '2rem', color: '#6b7280' }}>Loading current QR code...</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                {qrDocument ? (
                  <div style={{ textAlign: 'center', padding: '1rem', background: 'var(--gray-50)', borderRadius: '0.5rem', border: '1px solid var(--gray-200)' }}>
                    <p style={{ fontSize: '0.875rem', fontWeight: 600, color: '#6b7280', marginBottom: '0.75rem', textTransform: 'uppercase' }}>Current QR Code</p>
                    <img 
                      src={qrDocument.previewUrl || qrDocument.downloadUrl} 
                      alt="Current QR Code" 
                      style={{ maxWidth: '200px', maxHeight: '200px', margin: '0 auto', borderRadius: '0.375rem', border: '2px solid var(--gray-300)' }} 
                    />
                  </div>
                ) : (
                  <div style={{ textAlign: 'center', padding: '1rem', background: 'var(--gray-50)', borderRadius: '0.5rem', border: '1px solid var(--gray-200)', color: '#6b7280', fontSize: '0.875rem' }}>
                    No QR code currently set.
                  </div>
                )}

                <div className="form-group">
                  <label className="form-label" style={{ fontWeight: 600 }}>Upload New QR Code Image</label>
                  <input
                    type="file"
                    accept="image/jpeg, image/png, image/webp"
                    onChange={handleFileChange}
                    className="form-input"
                    style={{ padding: '0.5rem' }}
                  />
                  <p style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: '0.25rem' }}>
                    Supported formats: JPEG, PNG, WEBP (Max 5MB)
                  </p>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '0.5rem' }}>
                  <button className="btn btn-secondary" onClick={() => { setQrModalOpen(false); setSelectedFile(null); }} disabled={uploading}>
                    Cancel
                  </button>
                  <button className="btn btn-primary" onClick={handleUploadQr} disabled={!selectedFile || uploading} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <Upload size={16} />
                    {uploading ? 'Uploading...' : 'Save QR Code'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {payModalOpen && (
        <div className="modal-overlay" style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}>
          <div className="modal-content card" style={{ width: '100%', maxWidth: '600px', padding: '2rem', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 600 }}>Record Manual Payment</h2>
              <button onClick={() => setPayModalOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6b7280' }}>
                <X size={20} />
              </button>
            </div>

            {/* Payment Mode Tabs */}
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem' }}>
              <button
                type="button"
                className={`btn ${paymentMode === 'franchise' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                onClick={() => { setPaymentMode('franchise'); setRollNumber(''); setRollNumberStudent(null); setSelectedStudentId(''); }}
                style={{ flex: 1 }}
              >
                Franchise Student
              </button>
              <button
                type="button"
                className={`btn ${paymentMode === 'manual' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                onClick={() => { setPaymentMode('manual'); setSelectedFranchiseId(''); setSelectedStudentId(''); setRollNumber(''); setRollNumberStudent(null); }}
                style={{ flex: 1 }}
              >
                Manual (by Roll No.)
              </button>
            </div>

            {/* Franchise Mode */}
            {paymentMode === 'franchise' && (
              <>
                <div className="form-group">
                  <label className="form-label">Franchise</label>
                  <select 
                    className="form-select" 
                    value={selectedFranchiseId} 
                    onChange={(e) => {
                      setSelectedFranchiseId(e.target.value);
                      setSelectedStudentId('');
                    }}
                  >
                    <option value="">Select Franchise...</option>
                    {franchises?.map(f => (
                      <option key={f.id} value={f.id}>{f.organization_name}</option>
                    ))}
                  </select>
                </div>

                {selectedFranchiseId && (
                  <div className="form-group">
                    <label className="form-label">Student</label>
                    <select 
                      className="form-select" 
                      value={selectedStudentId} 
                      onChange={(e) => setSelectedStudentId(e.target.value)}
                    >
                      <option value="">Select Student...</option>
                      {filteredStudents?.map(s => (
                        <option key={s.id} value={s.id}>{s.users?.full_name} ({s.student_id_number})</option>
                      ))}
                    </select>
                  </div>
                )}
              </>
            )}

            {/* Manual Mode */}
            {paymentMode === 'manual' && (
              <div className="form-group">
                <label className="form-label">Roll Number</label>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <input
                    className="form-input"
                    value={rollNumber}
                    onChange={(e) => { setRollNumber(e.target.value); setRollNumberStudent(null); setSelectedStudentId(''); }}
                    placeholder="Enter student roll number / ID"
                    style={{ flex: 1 }}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleRollNumberLookup(); }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleRollNumberLookup}
                    disabled={rollNumberLoading || !rollNumber.trim()}
                  >
                    {rollNumberLoading ? 'Searching...' : 'Lookup'}
                  </button>
                </div>
                {rollNumberStudent && (
                  <div style={{ marginTop: '0.75rem', padding: '0.75rem', background: '#f0fdf4', borderRadius: 'var(--radius-md)', border: '1px solid #bbf7d0' }}>
                    <span style={{ fontSize: '0.875rem', color: '#166534' }}>
                      Found: <strong>{rollNumberStudent.users?.full_name}</strong> — {rollNumberStudent.courses?.name}
                    </span>
                  </div>
                )}
              </div>
            )}

            {selectedStudentId && studentCourse && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem', marginBottom: '1.5rem', marginTop: '1rem' }}>
                  <div style={{ background: 'var(--gray-50)', padding: '0.75rem', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.75rem', color: '#6b7280', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Course Fee</div>
                    <div style={{ fontWeight: 600 }}>₹{courseFee.toLocaleString()}</div>
                  </div>
                  <div style={{ background: '#f0fdf4', padding: '0.75rem', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.75rem', color: '#6b7280', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Total Paid</div>
                    <div style={{ fontWeight: 600, color: '#22c55e' }}>₹{totalPaid.toLocaleString()}</div>
                  </div>
                  <div style={{ background: '#fef2f2', padding: '0.75rem', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
                    <div style={{ fontSize: '0.75rem', color: '#6b7280', textTransform: 'uppercase', marginBottom: '0.25rem' }}>Due</div>
                    <div style={{ fontWeight: 600, color: '#ef4444' }}>₹{totalDue.toLocaleString()}</div>
                  </div>
                </div>

                {totalDue > 0 ? (
                  <>
                    <div className="form-group">
                      <label className="form-label">Payment Amount</label>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '0.5rem' }}>
                        {[
                          { value: 'full', label: 'Full' },
                          { value: 'half', label: '50%' },
                          { value: 'quarter', label: '25%' },
                          { value: 'custom', label: 'Custom' },
                        ].map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            className={`btn ${paymentType === opt.value ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                            onClick={() => setPaymentType(opt.value)}
                            style={{ fontSize: '0.875rem' }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {paymentType === 'custom' && (
                      <div className="form-group">
                        <label className="form-label">Custom Amount (₹)</label>
                        <input
                          className="form-input"
                          type="number"
                          min="1"
                          max={totalDue}
                          value={customAmount}
                          onChange={(e) => setCustomAmount(e.target.value)}
                          placeholder="Enter amount"
                        />
                      </div>
                    )}

                    <div style={{ background: 'var(--gray-50)', padding: '1rem', borderRadius: 'var(--radius-md)', marginBottom: '1rem', textAlign: 'center' }}>
                      <span style={{ fontSize: '0.875rem', color: '#6b7280' }}>Amount to pay: </span>
                      <span style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--primary-600)' }}>
                        ₹{calculatePayAmount(courseFee, totalDue).toLocaleString()}
                      </span>
                    </div>

                    <div className="form-group">
                      <label className="form-label">Payment Method *</label>
                      <select className="form-select" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                        <option value="upi">UPI</option>
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="cash">Cash</option>
                        <option value="cheque">Cheque</option>
                        <option value="card">Card</option>
                        <option value="other">Other</option>
                      </select>
                    </div>

                    <div className="form-group">
                      <label className="form-label">Transaction ID *</label>
                      <input
                        className="form-input"
                        value={transactionId}
                        onChange={(e) => setTransactionId(e.target.value)}
                        placeholder="Enter transaction reference"
                      />
                    </div>

                    <div className="form-group">
                      <label className="form-label">Remarks (Optional)</label>
                      <input
                        className="form-input"
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        placeholder="Any additional notes"
                      />
                    </div>
                  </>
                ) : (
                  <div style={{ textAlign: 'center', padding: '1.5rem', background: '#f0fdf4', color: '#166534', borderRadius: 'var(--radius-md)', border: '1px solid #bbf7d0' }}>
                    This student has no pending fee dues.
                  </div>
                )}
              </>
            )}

            {paymentMode === 'manual' && !selectedStudentId && rollNumber && !rollNumberLoading && (
              <div style={{ textAlign: 'center', padding: '1rem', color: '#9ca3af', fontSize: '0.875rem' }}>
                Enter a roll number and click Lookup to find the student.
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '1.5rem', borderTop: '1px solid var(--gray-200)', paddingTop: '1.5rem' }}>
              <button className="btn btn-secondary" onClick={() => setPayModalOpen(false)} disabled={submittingPay}>Cancel</button>
              <button 
                className="btn btn-primary" 
                onClick={handlePaySubmit} 
                disabled={submittingPay || !selectedStudentId || totalDue <= 0}
              >
                {submittingPay ? 'Processing...' : 'Confirm Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Invoice Config Modal (bill items) ── */}
      {invoiceConfigOpen && (
        <div className="modal-overlay" style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60 }}>
          <div className="modal-content card" style={{ width: '100%', maxWidth: '520px', padding: '2rem', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 600 }}>Invoice — Bill Items</h2>
              <button onClick={handleCloseInvoice} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6b7280' }}><X size={20} /></button>
            </div>
            <p style={{ fontSize: '0.875rem', color: '#4b5563', marginBottom: '1.5rem' }}>
              Add line items for <strong>{invoiceData?.studentName}</strong>. Each item requires a particular name and amount.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1rem' }}>
              {invoiceItems.map((item, idx) => (
                <div key={idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <input type="text" className="form-input" placeholder="Particular (e.g. Admission Fees)"
                    value={item.particular}
                    onChange={e => handleInvoiceItemChange(idx, 'particular', e.target.value)}
                    style={{ flex: 2 }} />
                  <input type="number" className="form-input" placeholder="Amount (₹)" min="0"
                    value={item.amount}
                    onChange={e => handleInvoiceItemChange(idx, 'amount', e.target.value)}
                    style={{ flex: 1 }} />
                  {invoiceItems.length > 1 && (
                    <button type="button" onClick={() => handleRemoveInvoiceItem(idx)} className="btn-icon"
                      style={{ padding: '0.5rem', background: 'none', border: 'none', color: 'var(--danger-500)', cursor: 'pointer', flexShrink: 0 }}
                      title="Remove item"><Trash2 size={16} /></button>
                  )}
                </div>
              ))}
            </div>

            <button type="button" onClick={handleAddInvoiceItem} className="btn btn-secondary btn-sm"
              style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1.5rem' }}>
              <Plus size={16} /> Add Item
            </button>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', borderTop: '1px solid var(--gray-200)', paddingTop: '1.5rem' }}>
              <button type="button" onClick={handleCloseInvoice} className="btn btn-secondary">Cancel</button>
              <button type="button" onClick={handleInvoiceConfigConfirm} className="btn btn-primary">Generate Invoice</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Invoice Preview Modal ── */}
      {invoicePreviewOpen && invoiceData && (
        <div className="modal-overlay" style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}>
          <div className="modal-content card" style={{ width: '90%', maxWidth: '1000px', height: '90vh', display: 'flex', flexDirection: 'column', padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '1.5rem', borderBottom: '1px solid #e5e7eb', display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#f9fafb' }}>
              <div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Receipt style={{ color: '#1e3a8a' }} /> Invoice Preview
                </h2>
                <p style={{ margin: '0.25rem 0 0', color: '#4b5563', fontSize: '0.875rem' }}>
                  {invoiceData.studentName} — {invoiceData.registrationNo}
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <PDFDownloadLink
                  document={<InvoiceTemplate {...invoiceData} />}
                  fileName={`Invoice_${invoiceData.registrationNo || '000'}.pdf`}
                  className="btn btn-primary"
                  style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  {({ loading }) => loading ? 'Preparing...' : (<><FileText size={18} /> Download PDF</>)}
                </PDFDownloadLink>
                <button onClick={handleCloseInvoice}
                  style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '50%', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#6b7280' }}>
                  <X size={20} />
                </button>
              </div>
            </div>
            <div style={{ flex: 1, backgroundColor: '#e5e7eb', padding: '1rem' }}>
              <PDFViewer width="100%" height="100%" style={{ border: 'none', borderRadius: '0.5rem', backgroundColor: '#fff', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}>
                <InvoiceTemplate {...invoiceData} />
              </PDFViewer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};


const paymentColumns = [
  { source: 'created_at', label: 'Date', sortable: true, render: (v) => v ? format(new Date(v), 'PP') : '-' },
  { source: 'students.users.full_name', label: 'Student', render: (v, r) => (
    <>
      <div style={{ fontWeight: 500 }}>{v}</div>
      <div style={{ fontSize: '0.75rem', color: '#6b7280' }}>{r.students?.student_id_number}</div>
    </>
  ) },
  { source: 'courses.name', label: 'Course' },
  { source: 'franchises.organization_name', label: 'Franchise' },
  { source: 'paid_amount', label: 'Amount', sortable: true, render: (v) => <span style={{ fontWeight: 500, color: '#22c55e' }}>₹{Number(v).toLocaleString()}</span> },
  { source: 'payment_type', label: 'Type', render: (v) => <span style={{ textTransform: 'capitalize' }}>{v}</span> },
  { source: 'payment_method', label: 'Method', render: (v) => <span style={{ textTransform: 'capitalize' }}>{(v || '').replace(/_/g, ' ')}</span> },
  { source: 'transaction_id', label: 'Transaction ID', render: (v) => <code style={{ fontSize: '0.75rem' }}>{v}</code> },
  { source: 'status', label: 'Status', sortable: true, render: (v) => (
    <span className={`badge badge-${v === 'completed' ? 'success' : v === 'failed' ? 'danger' : 'warning'}`}>{v}</span>
  ) },
];

export default AdminPayments;
