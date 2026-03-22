
import React, { useState } from 'react';
import { auth } from '../lib/firebase';
import { ShieldCheck, Loader2, AlertTriangle, Lock, Mail, ShieldAlert, UserPlus, LogIn, ArrowLeft } from 'lucide-react';

interface LoginViewProps {
  authError?: string | null;
}

export const LoginView: React.FC<LoginViewProps> = ({ authError }) => {
  const [isRegistering, setIsRegistering] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(authError || null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Sync prop updates (e.g. from App.tsx signOut due to allowlist rejection)
  React.useEffect(() => {
      if (authError) setError(authError);
  }, [authError]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccessMessage(null);

    // Password Reset Logic
    if (isResettingPassword) {
        try {
            await auth.sendPasswordResetEmail(email);
            setSuccessMessage("Password reset link sent! Check your inbox.");
            setLoading(false);
        } catch (err: any) {
            console.error("Reset Error:", err);
            if (err.code === 'auth/invalid-email') setError("Invalid email address.");
            else if (err.code === 'auth/user-not-found') setError("No user found with this email.");
            else setError("Failed to send reset email. " + err.message);
            setLoading(false);
        }
        return;
    }

    if (isRegistering && password !== confirmPassword) {
        setError("Passwords do not match.");
        setLoading(false);
        return;
    }

    try {
      if (isRegistering) {
        await auth.createUserWithEmailAndPassword(email, password);
      } else {
        await auth.signInWithEmailAndPassword(email, password);
      }
      // Successful auth triggers App.tsx onAuthStateChanged
      // App.tsx then performs the Allowlist check.
    } catch (err: any) {
      console.error("Auth Error:", err);
      
      // Map Firebase error codes to user-friendly messages
      if (err.code === 'auth/invalid-credential' || err.code === 'auth/user-not-found' || err.code === 'auth/wrong-password') {
        setError("Invalid email address or password.");
      } else if (err.code === 'auth/too-many-requests') {
        setError("Too many failed attempts. Please try again later.");
      } else if (err.code === 'auth/user-disabled') {
        setError("This account has been disabled.");
      } else if (err.code === 'auth/email-already-in-use') {
        setError("This email is already registered. Please sign in.");
      } else if (err.code === 'auth/weak-password') {
        setError("Password must be at least 6 characters.");
      } else {
        setError("Authentication failed. " + (err.message || "Unknown error"));
      }
      setLoading(false);
    }
  };

  const toggleMode = () => {
      setIsRegistering(!isRegistering);
      setIsResettingPassword(false);
      setError(null);
      setSuccessMessage(null);
      setPassword('');
      setConfirmPassword('');
  };

  const toggleReset = () => {
      setIsResettingPassword(!isResettingPassword);
      setIsRegistering(false); // Can't register and reset at same time
      setError(null);
      setSuccessMessage(null);
  };

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-slate-100 p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl border border-slate-200 p-5 sm:p-8">
        <div className="text-center mb-8">
            <div className="w-16 h-16 bg-blue-600 rounded-xl flex items-center justify-center mx-auto mb-6 shadow-lg rotate-3">
              <span className="text-3xl font-black text-white">M</span>
            </div>
            <h1 className="text-2xl font-black text-slate-800 mb-2">Manufacturing MMS</h1>
            <p className="text-slate-500 text-sm font-medium">Manufacturing Management System</p>
        </div>

        {successMessage && (
             <div className="mb-6 p-4 bg-green-50 border border-green-200 rounded-lg text-left flex items-start animate-in fade-in slide-in-from-top-2">
                <ShieldCheck className="w-5 h-5 text-green-600 mr-2 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-green-700 leading-snug">{successMessage}</div>
             </div>
        )}

        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-left flex items-start animate-in fade-in slide-in-from-top-2">
            {error.includes("Access Denied") ? (
                <ShieldAlert className="w-5 h-5 text-red-600 mr-2 flex-shrink-0 mt-0.5" />
            ) : (
                <AlertTriangle className="w-5 h-5 text-red-600 mr-2 flex-shrink-0 mt-0.5" />
            )}
            <div className="text-sm text-red-600 leading-snug">{error}</div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
            {isResettingPassword && (
                <div className="text-center mb-2 animate-in fade-in">
                    <h3 className="text-lg font-bold text-slate-700">Reset Password</h3>
                    <p className="text-xs text-slate-500">Enter your email to receive a reset link.</p>
                </div>
            )}

            <div>
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5">Email Address</label>
                <div className="relative group">
                    <Mail className="w-4 h-4 absolute left-3 top-3 text-slate-400 group-focus-within:text-blue-500 transition-colors" />
                    <input 
                        type="email" 
                        required 
                        autoFocus
                        autoComplete="email"
                        autoCapitalize="none"
                        autoCorrect="off"
                        inputMode="email"
                        className="w-full pl-10 pr-4 py-3 border border-slate-300 rounded-lg text-base sm:text-sm font-medium text-slate-800 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all shadow-sm"
                        placeholder="user@example.com"
                        value={email}
                        onChange={e => setEmail(e.target.value)}
                    />
                </div>
            </div>

            {!isResettingPassword && (
                <div>
                    <div className="flex justify-between items-center mb-1.5">
                        <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest">Password</label>
                        {!isRegistering && (
                            <button type="button" onClick={toggleReset} className="text-[10px] font-bold text-blue-600 hover:text-blue-800 transition-colors">
                                Forgot Password?
                            </button>
                        )}
                    </div>
                    <div className="relative group">
                        <Lock className="w-4 h-4 absolute left-3 top-3 text-slate-400 group-focus-within:text-blue-500 transition-colors" />
                        <input 
                            type="password" 
                            required 
                            autoComplete={isRegistering ? "new-password" : "current-password"}
                            className="w-full pl-10 pr-4 py-3 border border-slate-300 rounded-lg text-base sm:text-sm font-medium text-slate-800 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all shadow-sm"
                            placeholder="••••••••"
                            value={password}
                            onChange={e => setPassword(e.target.value)}
                        />
                    </div>
                </div>
            )}

            {isRegistering && (
                <div className="animate-in slide-in-from-top-2 fade-in">
                    <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5">Confirm Password</label>
                    <div className="relative group">
                        <Lock className="w-4 h-4 absolute left-3 top-3 text-slate-400 group-focus-within:text-blue-500 transition-colors" />
                        <input 
                            type="password" 
                            required 
                            autoComplete="new-password"
                            className="w-full pl-10 pr-4 py-3 border border-slate-300 rounded-lg text-base sm:text-sm font-medium text-slate-800 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all shadow-sm"
                            placeholder="••••••••"
                            value={confirmPassword}
                            onChange={e => setConfirmPassword(e.target.value)}
                        />
                    </div>
                </div>
            )}

            <button 
                type="submit"
                disabled={loading}
                className="w-full bg-slate-900 text-white font-bold py-3.5 rounded-lg hover:bg-slate-800 transition-all shadow-lg hover:shadow-xl disabled:opacity-70 disabled:cursor-not-allowed flex items-center justify-center transform active:scale-[0.98]"
            >
                {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : (
                    isResettingPassword ? "Send Reset Link" :
                    isRegistering ? "Create Account" : "Sign In"
                )}
            </button>
        </form>
        
        <div className="mt-6 text-center">
            {isResettingPassword ? (
                <button 
                    type="button"
                    onClick={toggleReset}
                    className="text-sm font-bold text-slate-500 hover:text-slate-700 transition flex items-center justify-center mx-auto"
                >
                    <ArrowLeft className="w-4 h-4 mr-2"/> Back to Sign In
                </button>
            ) : (
                <button 
                    type="button"
                    onClick={toggleMode}
                    className="text-sm font-bold text-blue-600 hover:text-blue-800 transition flex items-center justify-center mx-auto"
                >
                    {isRegistering ? (
                        <><LogIn className="w-4 h-4 mr-2"/> Already have an account? Sign In</>
                    ) : (
                        <><UserPlus className="w-4 h-4 mr-2"/> Don't have an account? Register</>
                    )}
                </button>
            )}
        </div>
        
        <div className="mt-8 pt-6 border-t border-slate-100 text-center">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 inline-block">
                <p className="text-[10px] font-bold text-slate-400 flex items-center justify-center uppercase tracking-wider">
                    <ShieldCheck className="w-3.5 h-3.5 mr-1.5 text-slate-500" />
                    Strict Allowlist Enforced
                </p>
                {isRegistering && (
                    <p className="text-[9px] text-slate-400 mt-1 max-w-xs mx-auto">
                        Account creation does not grant automatic access. An administrator must authorize your email.
                    </p>
                )}
            </div>
        </div>
      </div>
    </div>
  );
};
