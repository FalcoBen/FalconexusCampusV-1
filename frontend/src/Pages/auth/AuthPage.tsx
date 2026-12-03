import AuthBranding from './components/AuthBranding';
import AuthCard from './components/AuthCard';
import { useState } from 'react';
import { ThemeToggle } from '../../theme/ThemeToggle';
import LegalFooter from '../../components/legal/LegalFooter';

export default function AuthPage() {
  const [activeTab, setActiveTab] = useState<'signin' | 'signup'>('signin');

  return (
    <div className="min-h-screen flex flex-col bg-bg-main">
      <main className="relative flex-1 w-full px-gutter-desktop pt-space-md">
        <div className="absolute right-gutter-desktop top-space-md z-10">
          <ThemeToggle />
        </div>
        <div className="relative w-full rounded-2xl overflow-hidden border border-outline bg-surface-container-lowest">
          <div className="relative grid grid-cols-1 lg:grid-cols-12 gap-0 min-h-[calc(100vh-7.5rem)]">
            <AuthBranding />
            <AuthCard activeTab={activeTab} onTabChange={setActiveTab} />
          </div>
        </div>
      </main>
      <LegalFooter />
    </div>
  );
}
