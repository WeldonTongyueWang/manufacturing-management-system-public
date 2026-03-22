
import React from 'react';
import { Layers, Database, Archive, Factory, Settings, RefreshCcw, User } from 'lucide-react';

interface LayoutProps {
  children: React.ReactNode;
  activeTab: string;
  onTabChange: (tab: string) => void;
  isSyncing?: boolean;
  onForceSync?: () => void;
  allowedTabs: string[];
  currentUser?: string;
}

export const Layout: React.FC<LayoutProps> = ({ children, activeTab, onTabChange, isSyncing, onForceSync, allowedTabs, currentUser }) => {
  const normalizedUser = String(currentUser || '').trim();
  const activeUserLabel = normalizedUser || 'Unknown user';
  const activeUserShortLabel = normalizedUser.includes('@')
    ? (normalizedUser.split('@')[0] || 'Unknown user')
    : activeUserLabel;
  
  // Definition of all possible tabs
  const allTabs = [
    { id: 'master', label: 'Master Data', icon: Database },
    { id: 'inventory', label: 'Inventory Manager', icon: Archive },
    { id: 'manufacturing', label: 'Manufacturing Planning', icon: Layers },
    { id: 'bpr', label: 'Batch Records', icon: Factory },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  // Filter based on permissions
  const visibleTabs = allTabs.filter(t => allowedTabs.includes(t.id));

  return (
    <div className="min-h-screen flex flex-col bg-slate-100">
      <header className="bg-slate-900 text-white p-3 sm:p-4 shadow-md sticky top-0 z-50">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4 md:gap-0">
          <div className="flex items-center space-x-2 w-full md:w-auto">
            <div className="w-8 h-8 bg-blue-500 rounded-md flex items-center justify-center font-bold flex-shrink-0">M</div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight whitespace-nowrap">Manufacturing MMS</h1>
            <button 
                onClick={onForceSync}
                disabled={isSyncing}
                className={`ml-auto md:ml-4 flex items-center px-3 py-2 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all border min-h-11 ${
                    isSyncing 
                    ? 'text-blue-400 border-blue-900/50 bg-blue-900/20 cursor-not-allowed' 
                    : 'text-slate-400 border-slate-700 hover:text-white hover:bg-slate-800 hover:border-slate-600'
                }`}
                title="Force Sync with Backend"
            >
                <RefreshCcw className={`w-3 h-3 mr-1.5 ${isSyncing ? 'animate-spin' : ''}`} />
                {isSyncing ? 'SYNCING' : 'SYNC'}
            </button>
            <div
              className="ml-2 inline-flex items-center gap-1 rounded-full border border-blue-700/60 bg-blue-900/30 px-1.5 py-0.5 whitespace-nowrap"
              title={activeUserLabel}
            >
              <User className="w-2.5 h-2.5 text-blue-200 flex-shrink-0" />
              <span className="text-[11px] font-semibold text-white">{activeUserShortLabel}</span>
            </div>
          </div>
          <nav className="flex space-x-1 overflow-x-auto w-full md:w-auto pb-1 md:pb-0 whitespace-nowrap">
            {visibleTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => onTabChange(tab.id)}
                  className={`flex shrink-0 items-center px-4 py-3 rounded-md text-sm font-medium transition-colors whitespace-nowrap min-h-11 ${
                    isActive 
                      ? 'bg-blue-600 text-white' 
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 mr-2" />
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 relative">
        {children}
      </main>
      <footer className="bg-slate-200 p-4 text-center text-slate-500 text-xs font-medium">
          Manufacturing MMS • Configurable Backend • Append-Only Ledger
      </footer>
    </div>
  );
};
