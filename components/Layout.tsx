
import React, { useState, useEffect } from 'react';
import { useI18n } from '../lib/i18n';
import { LayoutDashboard, MapPin, Truck, Settings, Box, Wrench, Users, LogOut, Globe, Sliders, Menu, X, Calendar, ClipboardList, CalendarDays, Mail, LockKeyhole, Bell, Smartphone, BellOff, FolderKanban, Wallet } from 'lucide-react';
import { User, Lang } from '../lib/types';
import { ChangePasswordModal } from './modals/ChangePasswordModal';
import { api, isProductionDomain } from '../lib/db';
import { ReloadPrompt } from './ReloadPrompt'; // NEW

interface LayoutProps {
  children: React.ReactNode;
  user: User;
  onLogout: () => void;
  currentPage: string;
  onNavigate: (page: string, params?: any) => void;
}

// Convert VAPID key helper
function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export const Layout: React.FC<LayoutProps> = ({ children, user, onLogout, currentPage, onNavigate }) => {
  const { t, setLang, lang } = useI18n();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [pushSupported, setPushSupported] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);

  const handleNavigate = (page: string) => {
      onNavigate(page);
      setIsMobileMenuOpen(false); // Close menu on navigation
  };

  const handleLangChange = async (newLang: Lang) => {
      setLang(newLang);
      
      const isMock = !isProductionDomain || (localStorage.getItem('auth_token')?.startsWith('mock-token-'));
      if (!isMock && user.id) {
          try {
              // Persist language preference to DB
              await api.put(`/users/${user.id}`, { language: newLang });
          } catch (e) {
              console.error("Failed to save language preference", e);
          }
      }
  };

  // Sync initial language from user profile on load (if mismatched)
  useEffect(() => {
      if (user.language && user.language !== lang) {
          setLang(user.language as Lang);
      }
  }, [user.language]);

  // Check for SW and Push support + Auto Sync
  useEffect(() => {
      if ('serviceWorker' in navigator && 'PushManager' in window) {
          setPushSupported(true);
          
          // AUTO-HEAL: If permission is already granted, verify subscription with backend.
          // This fixes the issue where backend deleted a '410' record but client thinks it's active.
          if (Notification.permission === 'granted') {
              subscribeToPush(true); // silent sync
          }
      }
  }, []);

  const subscribeToPush = async (silent = false) => {
      const isMock = !isProductionDomain || (localStorage.getItem('auth_token')?.startsWith('mock-token-'));
      if (isMock) {
          if (!silent) alert("Push notifications require Production Backend.");
          return;
      }

      try {
          // 1. Get Public Key from Backend
          const { key } = await api.get('/notifications/vapid-key');
          if (!key) throw new Error("No VAPID key from server");

          // 2. Register Service Worker (if not already)
          const registration = await navigator.serviceWorker.ready;

          // 3. Subscribe (or get existing)
          // Note: calling subscribe() when one exists just returns the existing one, 
          // effectively ensuring we have a valid object.
          const subscription = await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(key)
          });

          // 4. Send to Backend (Upsert logic)
          // Even if we subscribed before, sending it again ensures the DB has the record
          // (in case it was deleted due to expiration error).
          await api.post('/notifications/subscribe', subscription);
          
          setIsSubscribed(true);
          if (!silent) alert("Notifikace aktivovány!");

      } catch (e: any) {
          console.error("Push Error:", e);
          setIsSubscribed(false);
          // Only show alert if user clicked the button manually
          if (!silent) alert("Chyba při aktivaci notifikací: " + e.message);
      }
  };

  const MenuLink = ({ page, icon: Icon, label }: { page: string, icon: any, label: string }) => (
    <button
      onClick={() => handleNavigate(page)}
      className={`flex items-center w-full px-4 py-3 text-sm font-medium transition-colors ${
        currentPage === page ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
      }`}
    >
      <Icon className="w-5 h-5 mr-3" />
      {label}
    </button>
  );

  return (
    <div className="flex h-screen bg-slate-100 overflow-hidden">
      {/* PWA Reload Prompt */}
      <ReloadPrompt />

      {/* Mobile Header */}
      <div className="md:hidden fixed top-0 left-0 right-0 bg-slate-900 text-white h-16 flex items-center justify-between px-4 z-40 shadow-md">
          <div className="font-bold text-lg bg-clip-text text-transparent bg-gradient-to-r from-blue-400 to-emerald-400">
            {t('app.name')}
          </div>
          <button onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)} className="p-2 text-slate-300 hover:text-white">
              {isMobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
      </div>

      {/* Mobile Backdrop */}
      {isMobileMenuOpen && (
          <div className="fixed inset-0 bg-black/50 z-30 md:hidden" onClick={() => setIsMobileMenuOpen(false)} />
      )}

      {/* Sidebar */}
      <aside className={`
          fixed md:relative z-40 h-full w-64 bg-slate-900 text-slate-100 flex flex-col flex-shrink-0 transition-transform duration-300 ease-in-out
          ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
          pt-16 md:pt-0
      `}>
        <div className="hidden md:block p-5 border-b border-slate-800">
          <h1 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-400 to-emerald-400">
            {t('app.name')}
          </h1>
          <div className="text-xs text-slate-500 mt-1 uppercase tracking-wider">{t(`role.${user.role}`)}</div>
        </div>
        
        {/* Mobile User Info in Sidebar Header */}
        <div className="md:hidden p-4 bg-slate-800 border-b border-slate-700">
             <div className="text-xs text-slate-400 uppercase tracking-wider mb-1">{t(`role.${user.role}`)}</div>
             <div className="font-medium truncate">{user.name}</div>
        </div>

        <nav className="flex-1 overflow-y-auto py-4">
          <MenuLink page="dashboard" icon={LayoutDashboard} label={t('menu.dashboard')} />
          
          {(user.role === 'admin' || user.role === 'maintenance' || user.role === 'operator') && (
            <MenuLink page="assets" icon={Box} label={t('menu.assets')} />
          )}

          {/* Requests visible to all */}
          <MenuLink page="requests" icon={ClipboardList} label={t('menu.requests')} />

          {/* Calendar for Maintenance/Admin */}
          {(user.role === 'admin' || user.role === 'maintenance') && (
             <MenuLink page="calendar" icon={CalendarDays} label={t('menu.calendar')} />
          )}

          {/* Maintenance separate tab for Admin/Maintenance */}
          {(user.role === 'admin' || user.role === 'maintenance') && (
             <MenuLink page="maintenance" icon={Calendar} label={t('menu.maintenance')} />
          )}

          {/* Locations only for Admin */}
          {user.role === 'admin' && (
             <MenuLink page="locations" icon={MapPin} label={t('menu.locations')} />
          )}
          
          {(user.role === 'admin' || user.role === 'maintenance') && (
             <MenuLink page="suppliers" icon={Truck} label={t('menu.suppliers')} />
          )}

          {user.role === 'admin' && (
            <>
              <MenuLink page="budget" icon={Wallet} label={t('menu.budget')} />
              <MenuLink page="projects" icon={FolderKanban} label={t('menu.projects')} />
              <MenuLink page="tech_config" icon={Sliders} label={t('menu.tech_config')} />
              <MenuLink page="users" icon={Users} label={t('menu.users')} />
              <MenuLink page="emails" icon={Mail} label={t('menu.emails')} />
              <MenuLink page="push_notifications" icon={Smartphone} label={t('menu.push_notifications')} />
              <div className="my-2 border-t border-slate-800"></div>
              <MenuLink page="settings" icon={Settings} label={t('menu.settings')} />
            </>
          )}
        </nav>

        <div className="p-4 border-t border-slate-800 bg-slate-900">
          <div className="flex items-center justify-between mb-4">
             <div className="flex space-x-2">
                <button onClick={() => handleLangChange('cs')} className={`text-xs p-1 rounded ${lang === 'cs' ? 'bg-blue-600 text-white' : 'text-slate-400'}`}>CZ</button>
                <button onClick={() => handleLangChange('en')} className={`text-xs p-1 rounded ${lang === 'en' ? 'bg-blue-600 text-white' : 'text-slate-400'}`}>EN</button>
                <button onClick={() => handleLangChange('uk')} className={`text-xs p-1 rounded ${lang === 'uk' ? 'bg-blue-600 text-white' : 'text-slate-400'}`}>UA</button>
             </div>
             {pushSupported && (
                 <button 
                    onClick={() => subscribeToPush(false)} 
                    className={`${isSubscribed ? 'text-green-500 hover:text-green-400' : 'text-slate-500 hover:text-yellow-400'} transition-colors`} 
                    title={isSubscribed ? "Notifikace aktivní" : "Aktivovat notifikace"}
                 >
                     {isSubscribed ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
                 </button>
             )}
             <Globe className="w-4 h-4 text-slate-500" />
          </div>
          <div className="flex items-center pt-2">
            <div className="w-8 h-8 rounded-full bg-blue-500 flex items-center justify-center text-xs font-bold mr-3">
              {user.name.charAt(0)}
            </div>
            <div className="flex-1 overflow-hidden">
              <div className="text-sm font-medium truncate">{user.name}</div>
              <div className="text-xs text-slate-400 truncate">{user.email}</div>
            </div>
            <div className="flex gap-1 ml-2">
                <button onClick={() => setIsPasswordModalOpen(true)} className="text-slate-400 hover:text-white" title="Změnit heslo">
                    <LockKeyhole className="w-4 h-4" />
                </button>
                <button onClick={onLogout} className="text-slate-400 hover:text-white">
                    <LogOut className="w-4 h-4" />
                </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-auto w-full pt-16 md:pt-0">
        <div className="p-4 md:p-10 max-w-7xl mx-auto">
           {children}
        </div>
      </main>

      <ChangePasswordModal 
        isOpen={isPasswordModalOpen} 
        onClose={() => setIsPasswordModalOpen(false)} 
        userId={user.id} 
      />
    </div>
  );
};
