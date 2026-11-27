import React from 'react';

interface PandaBetIconProps {
  size?: number;
  className?: string;
}

export const PandaBetIcon: React.FC<PandaBetIconProps> = ({
  size = 28,
  className = '',
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      {/* Emblem container */}
      <rect
        x="1"
        y="1"
        width="38"
        height="38"
        rx="10"
        fill="#0D1014"
        stroke="#ABF43F"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />

      {/* Panda ears */}
      <circle cx="12.2" cy="12.2" r="4.8" fill="#1B212A" stroke="#ABF43F" strokeOpacity="0.4" strokeWidth="1.1" />
      <circle cx="27.8" cy="12.2" r="4.8" fill="#1B212A" stroke="#ABF43F" strokeOpacity="0.4" strokeWidth="1.1" />
      <circle cx="12.2" cy="12.2" r="2.2" fill="#090B0E" />
      <circle cx="27.8" cy="12.2" r="2.2" fill="#090B0E" />

      {/* Geometric panda face */}
      <path
        d="M9.4 22.1C9.4 15.6 13.9 11.4 20 11.4C26.1 11.4 30.6 15.6 30.6 22.1C30.6 27.9 26.2 31.8 20 31.8C13.8 31.8 9.4 27.9 9.4 22.1Z"
        fill="#F8FAFC"
      />

      {/* Athletic tilted eye patches */}
      <ellipse
        cx="15.1"
        cy="20.9"
        rx="3.3"
        ry="4.2"
        transform="rotate(20 15.1 20.9)"
        fill="#0B0E13"
      />
      <ellipse
        cx="24.9"
        cy="20.9"
        rx="3.3"
        ry="4.2"
        transform="rotate(-20 24.9 20.9)"
        fill="#0B0E13"
      />

      {/* Focused electric-lime eyes */}
      <circle cx="15.7" cy="20.6" r="1.45" fill="#ABF43F" />
      <circle cx="24.3" cy="20.6" r="1.45" fill="#ABF43F" />

      {/* Geometric nose */}
      <path
        d="M17.8 24.7C18.5 24 21.5 24 22.2 24.7C21.8 25.8 20.8 26.8 20 26.8C19.2 26.8 18.2 25.8 17.8 24.7Z"
        fill="#0B0E13"
      />

      {/* Subtle confident contour */}
      <path
        d="M17.4 28.1C18.4 29.1 19.3 29.3 20 28.4C20.7 29.3 21.6 29.1 22.6 28.1"
        stroke="#0B0E13"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
