"use client";
import { motion } from "framer-motion";
import { LucideIcon } from "lucide-react";

interface StatsCardProps {
  title: string;
  value: string | number;
  change?: number;
  icon: LucideIcon;
  gradientClass: string;
  prefix?: string;
  suffix?: string;
}

export function StatsCard({ title, value, change, icon: Icon, gradientClass, prefix, suffix }: StatsCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="card card-hover p-4 flex flex-col gap-3"
    >
      {/* Label sits on its own row at the start, and wraps instead of overflowing */}
      <div className="min-w-0 text-left">
        <p className="text-[0.625rem] font-semibold leading-tight text-[#6B7280] dark:text-slate-400 uppercase tracking-wide break-words">
          {title}
        </p>
      </div>

      <div className="flex items-center gap-3">
        <div className={`${gradientClass} w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0`}>
          <Icon className="w-5 h-5 text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-lg font-bold leading-tight text-[#111827] dark:text-slate-100 truncate">
            {prefix}{typeof value === "number" ? value.toLocaleString("en-IN") : value}{suffix}
          </p>
          {change !== undefined && (
            <p className={`text-[0.625rem] mt-0.5 font-medium ${change >= 0 ? "text-green-600 dark:text-emerald-400" : "text-red-500 dark:text-rose-400"}`}>
              {change >= 0 ? "↑" : "↓"} {Math.abs(change)}% vs last month
            </p>
          )}
        </div>
      </div>
    </motion.div>
  );
}
