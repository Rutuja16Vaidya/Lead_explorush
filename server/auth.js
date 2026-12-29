import crypto from 'node:crypto';
import { db, id, now } from './db.js';

const SESSION_DAYS = 7;
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const hashPassword = (password, salt = crypto.randomBytes(16).toString('hex')) => `${salt}:${crypto.scryptSync(String(password), salt, 64).toString('hex')}`;
function verifyPassword(password, stored) { const [salt, expected] = String(stored || '').split(':'); if (!salt || !expected) return false; const actual = crypto.scryptSync(String(password), salt, 64).toString('hex'); return crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected)); }

export function createUser({ email, password, displayName = '', role = 'viewer' }) {
  if (!email || !password || String(password).length < 10) throw new Error('Email and a password of at least 10 characters are required.');
  const existing = db.prepare('SELECT id FROM users WHERE lower(email)=lower(?)').get(email); if (existing) throw new Error('A user with that email already exists.');
  const userId = id(); const timestamp = now(); db.prepare('INSERT INTO users (id,email,password_hash,display_name,role,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(userId, String(email).toLowerCase(), hashPassword(password), displayName || email, role, 'active', timestamp, timestamp); return db.prepare('SELECT id,email,display_name,role,status FROM users WHERE id=?').get(userId);
}

export function loginUser(email, password) {
  const user = db.prepare('SELECT * FROM users WHERE lower(email)=lower(?) AND status=\'active\'').get(email); if (!user || !verifyPassword(password, user.password_hash)) throw new Error('Invalid email or password.');
  const token = crypto.randomBytes(32).toString('base64url'); const timestamp = now(); const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString(); db.prepare('INSERT INTO auth_sessions (id,user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?,?)').run(id(), user.id, hashToken(token), expires, timestamp); return { token, expiresAt: expires, user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } };
}

export function currentUser(req) { const header = req.headers.authorization || ''; if (!header.startsWith('Bearer ')) return null; const token = header.slice(7); const row = db.prepare('SELECT u.id,u.email,u.display_name,u.role,u.status,s.expires_at FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(hashToken(token), now()); return row && row.status === 'active' ? { id: row.id, email: row.email, displayName: row.display_name, role: row.role } : null; }
export function logoutUser(req) { const header = req.headers.authorization || ''; if (header.startsWith('Bearer ')) db.prepare('DELETE FROM auth_sessions WHERE token_hash=?').run(hashToken(header.slice(7))); }
export function optionalAuth(req, _res, next) { req.user = currentUser(req); next(); }
export function requireAuth(roles = []) { return (req, res, next) => { const user = currentUser(req); if (!user) return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' }); if (roles.length && !roles.includes(user.role)) return res.status(403).json({ error: 'Insufficient permissions.', code: 'FORBIDDEN' }); req.user = user; next(); }; }
export function authRequiredByConfig(req, res, next) { if (String(process.env.AUTH_REQUIRED).toLowerCase() !== 'true') return optionalAuth(req, res, next); return requireAuth()(req, res, next); }
