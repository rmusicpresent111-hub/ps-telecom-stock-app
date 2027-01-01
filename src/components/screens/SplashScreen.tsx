'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useAppStore } from '@/store/appStore';
import { ensureDefaultUser } from '@/lib/local-auth';
import { seedDefaultCategoriesOffline } from '@/lib/offline-service';

const floatingIcons = ['📱', '🎧', '🔌', '⌚', '📺'];

// Pre-computed deterministic positions to avoid hydration mismatch
const iconPositions = [
  { ix: -45, iy: -77, ay: [-77, 150], left: '10%', top: '15%' },
  { ix: 108, iy: -115, ay: [-115, 80], left: '30%', top: '40%' },
  { ix: 77, iy: -47, ay: [-47, 180], left: '50%', top: '65%' },
  { ix: 38, iy: -240, ay: [-240, -60], left: '70%', top: '15%' },
  { ix: 131, iy: -14, ay: [-14, 120], left: '90%', top: '40%' },
];

export default function SplashScreen() {
  const { resetNavigation, hasSeenTutorial, _hasHydrated } = useAppStore();
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const duration = 3000;
    const interval = 30;
    const step = 100 / (duration / interval);
    const timer = setInterval(() => {
      setProgress((prev) => {
        const next = prev + step;
        if (next >= 100) {
          clearInterval(timer);
          return 100;
        }
        return next;
      });
    }, interval);

    // Hoisted so the effect cleanup can ALWAYS clear it — previously a leaked
    // hydration-wait interval could fire a second navigation after re-render.
    let hydrationWaiter: ReturnType<typeof setInterval> | null = null;
    // v2.80.0 audit L1 — belt-and-braces force boot (see the timeout below).
    let forceBootTimer: ReturnType<typeof setTimeout> | null = null;
    // Boot exactly once — the hydration fix and the force-boot can both reach
    // boot(); a second run would double-seed and re-navigate.
    let booted = false;

    // Wait for hydration + splash duration before navigating
    const navTimer = setTimeout(() => {
      // If store hasn't hydrated yet, wait a bit more
      if (!_hasHydrated) {
        hydrationWaiter = setInterval(() => {
          const state = useAppStore.getState();
          if (state._hasHydrated) {
            if (hydrationWaiter) clearInterval(hydrationWaiter);
            hydrationWaiter = null;
            void boot();
          }
        }, 100);
        // v2.80.0 audit L1 — if the store NEVER hydrates (corrupt
        // localStorage JSON used to hang rehydration forever and stick the
        // app on this splash at 100%), boot with defaults after 10s instead
        // of bricking the app. boot() runs exactly once (booted flag).
        forceBootTimer = setTimeout(() => {
          if (hydrationWaiter) {
            clearInterval(hydrationWaiter);
            hydrationWaiter = null;
            void boot();
          }
        }, 10_000);
        return;
      }
      void boot();
    }, duration);

    // No login system: guarantee the device-local profile exists (every
    // screen keys its data on user.id), then go straight into the app.
    async function boot() {
      if (booted) return;
      booted = true;
      const state = useAppStore.getState();
      if (!state.user) {
        try {
          const profile = await ensureDefaultUser();
          useAppStore.getState().setUser(profile);
        } catch {
          // IndexedDB unavailable — screens guard on user?.id and stay empty.
        }
      }
      // Top up a still-empty device with the 20 starter categories so the
      // Add Product form works right away. No-op when the owner already has
      // any categories.
      const uid = useAppStore.getState().user?.id;
      if (uid) {
        try {
          await seedDefaultCategoriesOffline(uid);
        } catch {
          // Seeding is best-effort; the + Add Category button still works.
        }
      }
      navigate();
    }

    function navigate() {
      if (!useAppStore.getState().hasSeenTutorial) {
        resetNavigation('welcome');
        return;
      }
      resetNavigation('dashboard');
    }

    return () => {
      clearInterval(timer);
      clearTimeout(navTimer);
      if (hydrationWaiter) clearInterval(hydrationWaiter);
      if (forceBootTimer) clearTimeout(forceBootTimer);
    };
  }, [resetNavigation, hasSeenTutorial, _hasHydrated]);

  return (
    <div className="animated-bg min-h-screen flex flex-col items-center justify-center relative overflow-hidden">
      {/* Floating background icons */}
      {floatingIcons.map((icon, i) => (
        <motion.div
          key={i}
          className="absolute text-4xl sm:text-5xl opacity-10 select-none"
          initial={{
            x: iconPositions[i].ix,
            y: iconPositions[i].iy,
            scale: 1,
          }}
          animate={{
            y: iconPositions[i].ay,
            scale: [1, 1.1],
          }}
          transition={{
            duration: 3 + i,
            repeat: Infinity,
            repeatType: 'reverse',
            ease: 'easeInOut',
          }}
          style={{
            left: iconPositions[i].left,
            top: iconPositions[i].top,
          }}
        >
          <span className="slow-zoom inline-block float-animation">{icon}</span>
        </motion.div>
      ))}

      {/* Center content */}
      <motion.div
        className="flex flex-col items-center gap-6 z-10"
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.8, ease: 'easeOut' }}
      >
        {/* App name with neon effect */}
        <motion.h1
          className="text-4xl sm:text-5xl font-bold neon-glow neon-pulse text-white tracking-wider"
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.3 }}
        >
          PS TELECOM
        </motion.h1>

        {/* Subtitle */}
        <motion.p
          className="text-white/50 text-sm tracking-widest uppercase"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.6 }}
        >
          Stock Management
        </motion.p>

        {/* Progress bar */}
        <motion.div
          className="w-48 sm:w-56 mt-8"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.8 }}
        >
          <div className="h-1 rounded-full bg-white/10 overflow-hidden">
            <motion.div
              className="h-full rounded-full"
              style={{
                background: 'linear-gradient(90deg, #D4A853, #A07C3E)',
                boxShadow: '0 0 10px rgba(212, 168, 83, 0.5)',
              }}
              initial={{ width: '0%' }}
              animate={{ width: `${progress}%` }}
              transition={{ duration: 0.1 }}
            />
          </div>
        </motion.div>
      </motion.div>

      {/* Bottom decorative line */}
      <motion.div
        className="absolute bottom-12 left-1/2 -translate-x-1/2 w-24 h-[2px] rounded-full"
        style={{
          background: 'linear-gradient(90deg, transparent, #D4A853, transparent)',
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 0.5, 0] }}
        transition={{ duration: 2, repeat: Infinity }}
      />
    </div>
  );
}
