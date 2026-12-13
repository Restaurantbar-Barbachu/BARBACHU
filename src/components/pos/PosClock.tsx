import React, { useEffect, useState } from 'react';

export const PosHeaderClock: React.FC = React.memo(() => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <>
      {new Date(nowMs).toLocaleDateString('es-MX', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })}
    </>
  );
});

PosHeaderClock.displayName = 'PosHeaderClock';

function formatElapsedTime(createdAt: string, nowMs: number): string {
  const start = new Date(createdAt).getTime();
  if (!Number.isFinite(start)) return '0m';
  const mins = Math.max(0, Math.floor((nowMs - start) / 60000));
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}h ${rem}m`;
}

export const PosElapsedTime: React.FC<{ createdAt: string }> = React.memo(({ createdAt }) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  return <>{formatElapsedTime(createdAt, nowMs)}</>;
});

PosElapsedTime.displayName = 'PosElapsedTime';
