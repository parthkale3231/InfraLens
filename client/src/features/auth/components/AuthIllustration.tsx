import { Cloud, Cpu, Database, Server } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

export function AuthIllustration() {
  const shouldReduceMotion = useReducedMotion();

  return (
    <div
      aria-hidden="true"
      className="relative w-full max-w-[460px] rounded-2xl border border-[#1d2a3d] bg-[#0c1320]/90 p-5 shadow-[0_20px_50px_-20px_rgba(2,6,23,0.8)]"
    >
      <div className="mb-3 flex items-center justify-between text-[11px] font-medium tracking-wider text-[#8596ad] uppercase">
        <span>Topology Dependency Model</span>
        <span className="font-mono text-[#22d3ee]">A -&gt; B</span>
      </div>

      <div className="relative">
        <svg
          viewBox="0 0 420 220"
          className="h-auto w-full"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="edgeCyan" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#a78bfa" stopOpacity="0.7" />
            </linearGradient>
          </defs>

          {/* Static dependency paths */}
          <path
            d="M110 62 L210 62 L210 110 L306 110"
            stroke="#263449"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M110 158 L210 158 L210 110"
            stroke="#263449"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M306 110 L345 110"
            stroke="#263449"
            strokeWidth="2"
            strokeLinecap="round"
          />

          {/* Subtle dependency trace pulse (disabled under reduced-motion) */}
          <motion.path
            d="M110 62 L210 62 L210 110 L306 110"
            stroke="url(#edgeCyan)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="6 8"
            animate={shouldReduceMotion ? undefined : { strokeDashoffset: [28, 0] }}
            transition={
              shouldReduceMotion
                ? undefined
                : { duration: 2.8, repeat: Infinity, ease: "linear" }
            }
          />
          <motion.path
            d="M110 158 L210 158 L210 110"
            stroke="#a78bfa"
            strokeOpacity="0.65"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="5 8"
            animate={shouldReduceMotion ? undefined : { strokeDashoffset: [26, 0] }}
            transition={
              shouldReduceMotion
                ? undefined
                : { duration: 3.2, repeat: Infinity, ease: "linear" }
            }
          />

          {/* Edge Gateway Node */}
          <rect
            x="16"
            y="38"
            width="94"
            height="48"
            rx="10"
            fill="#111b2b"
            stroke="#22d3ee"
            strokeOpacity="0.55"
            strokeWidth="1.4"
          />
          <text x="48" y="59" fill="#f1f5f9" fontSize="11" fontWeight="600">
            API Edge
          </text>
          <text x="48" y="74" fill="#8596ad" fontSize="9.5" fontFamily="monospace">
            Ingress
          </text>

          {/* Compute Node */}
          <rect
            x="16"
            y="134"
            width="94"
            height="48"
            rx="10"
            fill="#111b2b"
            stroke="#263449"
            strokeWidth="1.4"
          />
          <text x="48" y="155" fill="#f1f5f9" fontSize="11" fontWeight="600">
            Worker
          </text>
          <text x="48" y="170" fill="#8596ad" fontSize="9.5" fontFamily="monospace">
            Compute
          </text>

          {/* Core Service Hub */}
          <rect
            x="210"
            y="84"
            width="96"
            height="52"
            rx="10"
            fill="#172235"
            stroke="#a78bfa"
            strokeOpacity="0.65"
            strokeWidth="1.5"
          />
          <text x="242" y="106" fill="#f1f5f9" fontSize="11" fontWeight="600">
            Orders
          </text>
          <text x="242" y="121" fill="#a78bfa" fontSize="9.5" fontFamily="monospace">
            Service
          </text>

          {/* Primary Data Store */}
          <rect
            x="336"
            y="86"
            width="72"
            height="48"
            rx="10"
            fill="#111b2b"
            stroke="#22c55e"
            strokeOpacity="0.5"
            strokeWidth="1.4"
          />
          <text x="364" y="107" fill="#f1f5f9" fontSize="10.5" fontWeight="600">
            DB
          </text>
          <text x="364" y="122" fill="#8596ad" fontSize="9" fontFamily="monospace">
            Store
          </text>
        </svg>

        {/* Crisp Lucide node icons aligned inside SVG node headers */}
        <Cloud
          className="pointer-events-none absolute left-[6%] top-[23%] h-4 w-4 text-[#22d3ee]"
          strokeWidth={1.8}
        />
        <Cpu
          className="pointer-events-none absolute left-[6%] top-[67%] h-4 w-4 text-[#94a3b8]"
          strokeWidth={1.8}
        />
        <Server
          className="pointer-events-none absolute left-[52.5%] top-[44.5%] h-4 w-4 text-[#a78bfa]"
          strokeWidth={1.8}
        />
        <Database
          className="pointer-events-none absolute left-[82%] top-[45%] h-4 w-4 text-[#22c55e]"
          strokeWidth={1.8}
        />
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-[#1d2a3d] pt-3 text-[11px] text-[#94a3b8]">
        <span>Directed dependency tracing</span>
        <span>Blast-radius &amp; RootLens paths</span>
      </div>
    </div>
  );
}
