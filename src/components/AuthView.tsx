import React, { useState } from 'react';
import { ArrowRight, BookOpenCheck, CheckCircle2, KeyRound, Scale } from 'lucide-react';
import { apiFetch, setMemoryToken } from '../api';
import type { UserProfile } from '../types';

interface AuthViewProps {
  onAuthenticated: (user: UserProfile) => void;
}

type AuthMode = 'signin' | 'signup' | 'reset';

export const AuthView: React.FC<AuthViewProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'lawyer' | 'student' | 'researcher'>('lawyer');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [issuedResetToken, setIssuedResetToken] = useState('');
  const [pendingVerifyToken, setPendingVerifyToken] = useState('');
  const [pendingUser, setPendingUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (mode === 'signin') {
        const res = await apiFetch<{ user: UserProfile; token?: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        if (res.token) setMemoryToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'signup') {
        const res = await apiFetch<{
          user: UserProfile;
          token?: string;
          verificationToken?: string;
          verificationNotice?: string;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, fullName, role }),
        });
        if (res.token) setMemoryToken(res.token);
        if (res.verificationToken) {
          setPendingUser(res.user);
          setPendingVerifyToken(res.verificationToken);
          setNotice(res.verificationNotice || 'Verify your account to continue.');
        } else {
          onAuthenticated(res.user);
        }
      } else if (mode === 'reset') {
        if (!resetToken) {
          const res = await apiFetch<{ message: string; resetToken?: string }>('/api/auth/request-reset', {
            method: 'POST',
            body: JSON.stringify({ email }),
          });
          setNotice(res.message);
          if (res.resetToken) {
            setIssuedResetToken(res.resetToken);
            setResetToken(res.resetToken);
          }
        } else {
          const res = await apiFetch<{ user: UserProfile; token?: string }>('/api/auth/reset', {
            method: 'POST',
            body: JSON.stringify({ token: resetToken, newPassword }),
          });
          if (res.token) setMemoryToken(res.token);
          onAuthenticated(res.user);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete request.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyNow = async () => {
    if (!pendingVerifyToken) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ token: pendingVerifyToken }),
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenSample = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ user: UserProfile; token?: string }>('/api/auth/demo', {
        method: 'POST',
      });
      if (res.token) setMemoryToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open sample workspace.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full grid grid-cols-1 lg:grid-cols-12 bg-[#fafbf9]">
      {/* Left Editorial Panel */}
      <div className="hidden lg:flex lg:col-span-6 relative bg-[#143528] text-white overflow-hidden items-stretch">
        {!imgFailed ? (
          <img
            src="/src/assets/images/caseleaf_library_panel_1798117863967.jpg"
            alt="Quiet modern Indian legal research library desk with forest green leather blotter and law reporters"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-80"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#0d241b] via-[#143528] to-[#1f5741] flex items-center justify-center">
            <Scale className="w-24 h-24 text-[#b59449]/30" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0d241b]/95 via-[#143528]/55 to-[#0d241b]/45" />
        <div className="relative z-10 flex flex-col justify-between p-12 w-full">
          <div>
            <div className="font-display text-2xl font-semibold tracking-tight text-white">Caseleaf AI</div>
            <p className="text-sm text-[#dce5df] mt-1">Legal research workspace for Indian lawyers and students</p>
          </div>
          <div className="max-w-md space-y-5">
            <h1 className="font-display text-4xl font-semibold leading-tight text-white">
              Every answer grounded in verified pages and exact quotes.
            </h1>
            <p className="text-[15px] leading-relaxed text-[#e6ede8]">
              Upload agreements, scanned notices, spreadsheets, statutes, or meeting transcripts. Caseleaf keeps each matter isolated, flags uncertain OCR figures, and opens the exact supporting passage beside your answer.
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#dfd2b0]">
              <span>Matter-isolated workspace</span>
              <span aria-hidden="true">·</span>
              <span>English, Hindi &amp; Hinglish</span>
              <span aria-hidden="true">·</span>
              <span>PDF &amp; DOCX exports</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication Panel */}
      <div className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10 lg:p-16 bg-[#fafbf9]">
        <div className="w-full max-w-md space-y-8">
          <div className="lg:hidden">
            <div className="font-display text-2xl font-semibold text-[#143528]">Caseleaf AI</div>
            <p className="text-sm text-[#4f5f57] mt-1">Legal research workspace · India</p>
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-3xl font-semibold text-[#1c2722]">
              {mode === 'signin'
                ? 'Sign in to your chambers'
                : mode === 'signup'
                  ? 'Create your account'
                  : 'Reset password'}
            </h2>
            <p className="text-sm text-[#4f5f57]">
              Use fictional files until you finish your privacy check. Each account stays strictly separated.
            </p>
          </div>

          {pendingUser && pendingVerifyToken ? (
            <div className="border border-[#dde4df] bg-white p-6 space-y-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#184533] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-[#1c2722]">Confirm your email address</div>
                  <p className="text-sm text-[#4f5f57]">{notice}</p>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleVerifyNow}
                  disabled={loading}
                  className="px-4 py-2.5 bg-[#184533] text-white text-sm font-medium hover:bg-[#113325] transition-colors disabled:opacity-50"
                >
                  Verify &amp; enter workspace
                </button>
                <button
                  type="button"
                  onClick={() => onAuthenticated(pendingUser)}
                  className="px-4 py-2.5 border border-[#c8d2cb] text-[#1c2722] text-sm font-medium hover:bg-[#f2f6f3] transition-colors"
                >
                  Continue for now
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1 p-1 bg-[#edf1ee] rounded-md">
                {([
                  ['signin', 'Sign in'],
                  ['signup', 'Create account'],
                  ['reset', 'Reset'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setMode(key);
                      setError('');
                      setNotice('');
                    }}
                    className={`flex-1 py-2 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                      mode === key
                        ? 'bg-white text-[#143528] shadow-xs'
                        : 'text-[#4f5f57] hover:text-[#1c2722]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'signup' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="full-name" className="block text-xs font-medium text-[#37463e] mb-1.5">
                        Full name
                      </label>
                      <input
                        id="full-name"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Adv. Ananya Rao"
                        className="w-full px-3 py-2.5 text-sm bg-white border border-[#c8d2cb] text-[#1c2722] focus:border-[#184533]"
                      />
                    </div>
                    <div>
                      <label htmlFor="user-role" className="block text-xs font-medium text-[#37463e] mb-1.5">
                        Role
                      </label>
                      <select
                        id="user-role"
                        value={role}
                        onChange={(e) => setRole(e.target.value as 'lawyer' | 'student' | 'researcher')}
                        className="w-full px-3 py-2.5 text-sm bg-white border border-[#c8d2cb] text-[#1c2722]"
                      >
                        <option value="lawyer">Lawyer / Advocate</option>
                        <option value="student">Law Student</option>
                        <option value="researcher">Researcher</option>
                      </select>
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium text-[#37463e] mb-1.5">
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@chambers.example"
                    className="w-full px-3 py-2.5 text-sm bg-white border border-[#c8d2cb] text-[#1c2722]"
                  />
                </div>

                {mode !== 'reset' && (
                  <div>
                    <label htmlFor="auth-password" className="block text-xs font-medium text-[#37463e] mb-1.5">
                      Password
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      required
                      minLength={mode === 'signup' ? 8 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter password'}
                      className="w-full px-3 py-2.5 text-sm bg-white border border-[#c8d2cb] text-[#1c2722]"
                    />
                  </div>
                )}

                {mode === 'reset' && issuedResetToken && (
                  <>
                    <div>
                      <label htmlFor="reset-token" className="block text-xs font-medium text-[#37463e] mb-1.5">
                        Reset code
                      </label>
                      <input
                        id="reset-token"
                        type="text"
                        required
                        value={resetToken}
                        onChange={(e) => setResetToken(e.target.value)}
                        className="w-full px-3 py-2.5 text-sm font-mono bg-white border border-[#c8d2cb] text-[#1c2722]"
                      />
                    </div>
                    <div>
                      <label htmlFor="new-password" className="block text-xs font-medium text-[#37463e] mb-1.5">
                        New password
                      </label>
                      <input
                        id="new-password"
                        type="password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="At least 8 characters"
                        className="w-full px-3 py-2.5 text-sm bg-white border border-[#c8d2cb] text-[#1c2722]"
                      />
                    </div>
                  </>
                )}

                {error && (
                  <p role="alert" className="text-sm text-[#8a2424] bg-[#fdf3f2] border border-[#f2d0cd] px-3 py-2">
                    {error}
                  </p>
                )}

                {notice && (
                  <p className="text-sm text-[#184533] bg-[#f2f6f3] border border-[#d6e2d9] px-3 py-2">
                    {notice}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-[#184533] text-white text-sm font-medium hover:bg-[#113325] transition-colors disabled:opacity-50"
                >
                  {mode === 'reset' ? <KeyRound className="w-4 h-4" /> : null}
                  <span>
                    {loading
                      ? 'Please wait…'
                      : mode === 'signin'
                        ? 'Sign in'
                        : mode === 'signup'
                          ? 'Create account'
                          : resetToken
                            ? 'Set new password'
                            : 'Generate reset code'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              <div className="pt-5 border-t border-[#dde4df] space-y-3">
                <button
                  type="button"
                  onClick={handleOpenSample}
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-[#fbf8f0] border border-[#e3d4ad] text-[#5c4514] text-sm font-medium hover:bg-[#f5eedb] transition-colors disabled:opacity-50"
                >
                  <BookOpenCheck className="w-4 h-4" />
                  <span>Explore sample arbitration case</span>
                </button>
                <p className="text-xs text-[#5d6c64] text-center">
                  Opens an isolated workspace with fictional Indian records and contradictory clauses.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
