import type { Metadata, Viewport } from 'next';
import { Inter, Outfit } from 'next/font/google';
import { SessionIdleGuard } from '@/components/auth/SessionIdleGuard';
import { StaffSessionGuard } from '@/components/auth/StaffSessionGuard';
import './globals.css';

const display = Outfit({
  subsets: ['latin'],
  variable: '--font-display',
  display: 'swap',
});

const sans = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  // Client pages set the same "%s · e-Gurukul" shape with useDocumentTitle.
  title: { default: 'e-Gurukul', template: '%s · e-Gurukul' },
  description:
    'Premium live classes with selective student video, screen share, and privacy-minded bandwidth controls.',
  icons: {
    apple: '/apple-touch-icon.png',
    icon: [
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      { url: '/brand/icon-256.png', type: 'image/png', sizes: '256x256' },
    ],
  },
};

/** Same viewport on every phone/tablet/desktop browser; notch areas handled with safe-area insets. */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'dark',
  themeColor: '#05060a',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className={`${display.variable} ${sans.variable} font-sans antialiased min-h-screen`}>
        <SessionIdleGuard />
        {children}
        <StaffSessionGuard />
      </body>
    </html>
  );
}
