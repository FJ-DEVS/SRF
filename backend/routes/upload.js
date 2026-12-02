const express = require('express');
const multer = require('multer');
const router = express.Router();
const uploadController = require('../controllers/uploadController');
const authMiddleware = require('../middleware/auth');

// Files are held in memory just long enough to stream them to Spaces
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    cb(new Error('Only PDF, JPG, PNG, WEBP or HEIC files are allowed'));
  }
});

// Multer rejections (size / type) should read like every other API error
const handleUpload = (req, res, next) =>
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is larger than 10 MB' : err.message;
    res.status(400).json({ success: false, message });
  });

// Last-resort guard: answer with JSON (and the step that stalled) before the
// platform gateway turns a slow upload into a bare 504.
// Not a 504 itself: Cloudflare, in front of App Platform, replaces any origin
// 502/504 with its own error page, so the message would never reach the admin.
const UPLOAD_DEADLINE_MS = 25000;
const uploadDeadline = (req, res, next) => {
  req.uploadStage = 'receiving the file';
  const timer = setTimeout(() => {
    if (res.headersSent) return;
    console.error(`Upload timed out while ${req.uploadStage}`);
    res.status(503).json({ success: false, message: `Upload timed out while ${req.uploadStage}.` });
  }, UPLOAD_DEADLINE_MS);
  res.on('finish', () => clearTimeout(timer));
  res.on('close', () => clearTimeout(timer));
  next();
};

// Log every upload as it arrives and how it ended, so the runtime logs show
// whether a failing upload reaches this server at all
const logUpload = (req, res, next) => {
  const started = Date.now();
  console.log(`Upload request received: ${req.headers['content-length'] || '?'} bytes`);
  res.on('finish', () => console.log(`Upload request answered ${res.statusCode} in ${Date.now() - started}ms`));
  res.on('close', () => {
    if (!res.writableFinished) console.warn(`Upload request closed before an answer after ${Date.now() - started}ms`);
  });
  next();
};

router.post('/', logUpload, authMiddleware, uploadDeadline, handleUpload, uploadController.uploadFile);
router.delete('/', authMiddleware, uploadController.deleteFile);

module.exports = router;
