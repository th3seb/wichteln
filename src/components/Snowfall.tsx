import { useMemo } from 'react';

/** Dezorative Schneeflocken im Hintergrund (reines CSS-Animation, keine Assets). */
export default function Snowfall({ flakes = 16 }: { flakes?: number }) {
  const items = useMemo(
    () =>
      Array.from({ length: flakes }, (_, i) => ({
        left: (i * 6.7 + (i % 3) * 2) % 100,
        size: 10 + ((i * 13) % 16),
        duration: 9 + ((i * 17) % 14),
        delay: -((i * 29) % 22),
        opacity: 0.3 + ((i * 11) % 6) / 10,
      })),
    [flakes],
  );

  return (
    <div className="snow" aria-hidden="true">
      {items.map((f, i) => (
        <span
          key={i}
          style={{
            left: `${f.left}%`,
            fontSize: f.size,
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
            opacity: f.opacity,
          }}
        >
          ❄
        </span>
      ))}
    </div>
  );
}
