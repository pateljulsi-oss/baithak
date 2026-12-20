import React, { useEffect, useState } from 'react';
import { Lock, LogIn, LogOut, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { useBaithak } from '../../context/BaithakContext';
import { BaithakApiError } from '../../services/baithakApi';
import { Modal } from '../ui/Modal';

interface OrganiserAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type AuthTab = 'login' | 'register' | 'confirm';

export const OrganiserAuthModal: React.FC<OrganiserAuthModalProps> = ({ isOpen, onClose }) => {
  const {
    authSession,
    isAuthenticating,
    isSyncingBackend,
    backendBaseUrl,
    loginWithBackend,
    registerWithBackend,
    confirmWithBackend,
    logoutFromBackend,
    refreshEventsFromBackend,
  } = useBaithak();

  const [tab, setTab] = useState<AuthTab>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmationCode, setConfirmationCode] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setErrorMsg('');
      setInfoMsg('');
    }
  }, [isOpen]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    try {
      await loginWithBackend(email.trim(), password);
      setPassword('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof BaithakApiError ? err.message : 'Unable to sign in.');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters long.');
      return;
    }
    try {
      const res = await registerWithBackend(email.trim(), password, name.trim());
      if (res.userConfirmed) {
        setInfoMsg(`${res.message} You can sign in now.`);
        setTab('login');
      } else {
        setInfoMsg(res.message);
        setTab('confirm');
      }
    } catch (err) {
      setErrorMsg(err instanceof BaithakApiError ? err.message : 'Unable to register.');
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    try {
      const msg = await confirmWithBackend(email.trim(), confirmationCode.trim());
      setInfoMsg(msg);
      setConfirmationCode('');
      setTab('login');
    } catch (err) {
      setErrorMsg(err instanceof BaithakApiError ? err.message : 'Invalid verification code.');
    }
  };

  const handleLogout = async () => {
    setErrorMsg('');
    await logoutFromBackend();
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={authSession ? 'Organiser Account' : 'Organiser Sign-In'}
      subtitle={
        authSession
          ? 'Authenticated session for cloud event storage and seating optimization.'
          : 'Sign in or create an organiser account to persist celebrations on the Baithak backend.'
      }
      maxWidthClass="max-w-md"
    >
      {authSession ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#2E6B4E]/35 bg-[#2E6B4E]/5 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2E6B4E]">
              <ShieldCheck className="h-4 w-4" />
              <span>Authenticated Session Active</span>
            </div>
            <p className="text-sm font-medium text-[#302C27]">{authSession.email}</p>
            <p className="font-mono text-[11px] text-[#8D7B68] truncate">
              Subject: {authSession.organiserSub || 'Verified JWT'}
            </p>
            {backendBaseUrl && (
              <p className="font-mono text-[11px] text-[#8D7B68] truncate">
                API: {backendBaseUrl}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2.5 pt-1">
            <button
              type="button"
              disabled={isSyncingBackend}
              onClick={() => void refreshEventsFromBackend()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2.5 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA] disabled:opacity-55"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#B68A50]" />
              <span>{isSyncingBackend ? 'Syncing...' : 'Refresh My Celebrations'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#A93B32]/40 bg-[#FFFDF8] px-4 py-2.5 text-xs font-medium text-[#A93B32] hover:bg-[#A93B32]/8"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Tabs */}
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F7F3EA] p-1">
            {(
              [
                { id: 'login', label: 'Sign In' },
                { id: 'register', label: 'Register' },
                { id: 'confirm', label: 'Confirm Code' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  setTab(item.id);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  tab === item.id
                    ? 'bg-[#FFFDF8] text-[#302C27] shadow-xs'
                    : 'text-[#8D7B68] hover:text-[#302C27]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {errorMsg && (
            <p className="rounded-lg border border-[#A93B32]/35 bg-[#A93B32]/8 px-3 py-2 text-xs text-[#A93B32]">
              {errorMsg}
            </p>
          )}
          {infoMsg && (
            <p className="rounded-lg border border-[#2E6B4E]/35 bg-[#2E6B4E]/8 px-3 py-2 text-xs text-[#2E6B4E]">
              {infoMsg}
            </p>
          )}

          {tab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#302C27] mb-1">Email *</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="planner@baithak.in"
                  required
                  className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#302C27] mb-1">Password *</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={isAuthenticating}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#35463D] px-4 py-2.5 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830] disabled:opacity-60"
              >
                <LogIn className="h-4 w-4" />
                <span>{isAuthenticating ? 'Signing In...' : 'Sign In'}</span>
              </button>
            </form>
          )}

          {tab === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#302C27] mb-1">
                  Planner Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Anjali Deshmukh"
                  className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#302C27] mb-1">Email *</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="planner@baithak.in"
                  required
                  className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#302C27] mb-1">
                  Password (min 8 chars) *
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={8}
                  required
                  className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={isAuthenticating}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#B68A50] px-4 py-2.5 text-sm font-medium text-[#FFFDF8] hover:bg-[#9C733E] disabled:opacity-60"
              >
                <User className="h-4 w-4" />
                <span>{isAuthenticating ? 'Creating Account...' : 'Create Account'}</span>
              </button>
            </form>
          )}

          {tab === 'confirm' && (
            <form onSubmit={handleConfirm} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#302C27] mb-1">Email *</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#302C27] mb-1">
                  Verification Code *
                </label>
                <input
                  type="text"
                  value={confirmationCode}
                  onChange={(e) => setConfirmationCode(e.target.value)}
                  placeholder="6-digit Cognito code"
                  required
                  className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={isAuthenticating}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#35463D] px-4 py-2.5 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830] disabled:opacity-60"
              >
                <Lock className="h-4 w-4" />
                <span>{isAuthenticating ? 'Verifying...' : 'Confirm Email'}</span>
              </button>
            </form>
          )}
        </div>
      )}
    </Modal>
  );
};