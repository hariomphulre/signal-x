'use client';

import { useEffect, useRef, useState } from 'react';
import { FiFilter } from 'react-icons/fi';
import { FaCaretDown } from 'react-icons/fa';

export type ChallanStatusFilterValue = 'all' | 'pending' | 'received' | 'rejected' | 'overdue';

const STATUS_OPTIONS: Array<{ value: ChallanStatusFilterValue; label: string }> = [
  { value: 'all', label: 'All Statuses' },
  { value: 'pending', label: 'Pending' },
  { value: 'received', label: 'Paid' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'overdue', label: 'Deadline Crossed' },
];

type ChallanStatusFilterProps = {
  value: ChallanStatusFilterValue;
  onChange: (value: ChallanStatusFilterValue) => void;
};

const CLOSE_DELAY_MS = 200;

export function ChallanStatusFilter({ value, onChange }: ChallanStatusFilterProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isActive = value !== 'all';
  const currentLabel = STATUS_OPTIONS.find((opt) => opt.value === value)?.label ?? 'Status';

  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const openMenu = () => {
    clearCloseTimer();
    setOpen(true);
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    if (open) {
      document.addEventListener('pointerdown', handlePointerDown);
    }
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  useEffect(() => () => clearCloseTimer(), []);

  return (
    <div
      ref={containerRef}
      className="relative z-50"
      onMouseEnter={openMenu}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`px-4 py-2 text-sm font-medium transition-colors rounded flex items-center gap-2 ${
          isActive
            ? 'bg-[#669DF6] text-[#131314]'
            : 'bg-[#292A2D] text-[#9aa0a6] hover:bg-[#3c4043] hover:text-[#e8eaed]'
        }`}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <FiFilter className="inline shrink-0" />
        <span>{isActive ? currentLabel : 'Status'}</span>
        <FaCaretDown className="w-3 h-3 shrink-0 opacity-80" />
      </button>

      <div
        className={`absolute left-0 top-full pt-1 min-w-[12rem] transition-all duration-150 ${
          open
            ? 'opacity-100 visible pointer-events-auto'
            : 'opacity-0 invisible pointer-events-none'
        }`}
        role="listbox"
      >
        <ul className="py-1 text-sm text-[#e8eaed] bg-[#1e1e1e] border border-[#3c4043] rounded-md shadow-xl">
          {STATUS_OPTIONS.map((option) => {
            const isSelected = value === option.value;
            return (
              <li
                key={option.value}
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                className={`px-4 py-2 cursor-pointer transition-colors hover:bg-[#303134] flex items-center justify-between gap-3 ${
                  isSelected ? 'bg-[#2a2b2f] text-[#669DF6] font-medium' : 'text-[#9aa0a6]'
                }`}
              >
                <span>{option.label}</span>
                {isSelected && <span className="text-[#669DF6] font-bold">✓</span>}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
