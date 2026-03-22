import React from 'react';
import { WifiOff } from 'lucide-react';

export const FirestoreHealthCheck: React.FC = () => {
  return (
    <div className="flex items-center text-xs text-slate-500 bg-slate-100 px-3 py-1 rounded-full border border-slate-200" title="Firestore connectivity checks are disabled in this build.">
      <WifiOff className="w-3 h-3 mr-2" /> Firestore Disabled
    </div>
  );
};
