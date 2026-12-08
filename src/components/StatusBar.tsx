import React from 'react';
import {
  Play,
  Pause,
  RotateCcw,


  Sun,
  Moon,
  Maximize2,
  Minimize2,


} from 'lucide-react';
import { WardSimulationState } from '../types';

interface StatusBarProps {
  simulationState: WardSimulationState | null;
  onTogglePlay: () => void;
  onSetSpeed: (speed: number) => void;
  onScrub: (minute: number) => void;
  onReset: () => void;
  isOverviewMode: boolean;
  onToggleOverviewMode: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  simulationState,
  onTogglePlay,
  onSetSpeed,
  onScrub,
  onReset,
  isOverviewMode,
  onToggleOverviewMode,
  theme,
  onToggleTheme,



}) => {


  const currentMin = simulationState?.current_time_offset_min ?? 0;
  const isPlaying = simulationState?.is_playing ?? false;
  const speed = simulationState?.speed_multiplier ?? 1;

  const hours = Math.floor(currentMin / 60);
  const minutes = currentMin % 60;
  const simTimeFormatted = `T+${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;

  return (
    <footer className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-4 py-2 text-xs">
      <span className="text-muted-foreground">Simulation playback</span>
      {/* Right: Simulation Controls & Display Toggles */}
      <div className="flex items-center space-x-2.5 shrink-0">
        {/* Simulation Clock */}
        <div className="flex items-center space-x-1 text-right font-mono font-bold text-[12px] text-text-primary px-1.5 py-0.5 rounded-[2px] bg-surface-2 border border-surface-border-subtle">
          <span className="text-text-muted font-normal text-[10px]">TIME:</span>
          <span>{simTimeFormatted}</span>
        </div>

        {/* Time Slider */}
        <div className="flex items-center space-x-1">
          <input
            type="range"
            min="0"
            max="1440"
            value={currentMin}
            onChange={(e) => onScrub(parseInt(e.target.value, 10))}
            className="w-16 sm:w-24 xl:w-36 h-1 bg-surface-3 rounded-[2px]"
            title="Scrub Simulation Time (0h to 24h)"
          />
        </div>

        {/* Play/Pause */}
        <button
          onClick={onTogglePlay}
          className="p-1 rounded-[2px] bg-surface-2 hover:bg-surface-3 text-text-primary border border-surface-border transition"
          title={isPlaying ? "Pause Simulation (Space)" : "Play Simulation (Space)"}
        >
          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 text-alarm-low" />}
        </button>

        {/* Speed toggle */}
        <button
          onClick={() => onSetSpeed(speed === 1 ? 2 : speed === 2 ? 5 : speed === 5 ? 10 : 1)}
          className="px-1.5 py-0.5 rounded-[2px] bg-surface-2 hover:bg-surface-3 text-text-primary border border-surface-border font-mono font-bold text-[10px] transition"
          title="Simulation Playback Multiplier"
        >
          {speed}x
        </button>

        {/* Reset */}
        <button
          onClick={onReset}
          className="p-1 rounded-[2px] hover:bg-surface-2 text-text-muted hover:text-text-primary transition"
          title="Reset Simulation to T+00:00"
        >
          <RotateCcw className="w-3 h-3" />
        </button>

        <div className="h-4 w-px bg-surface-border mx-0.5" />

        {/* Ward Overview Wall Mode Toggle */}
        <button
          onClick={onToggleOverviewMode}
          className={`p-1 rounded-[2px] border transition ${
            isOverviewMode
              ? 'bg-alarm-low-surface border-alarm-low text-alarm-low'
              : 'bg-surface-2 border-surface-border text-text-secondary hover:text-text-primary'
          }`}
          title={isOverviewMode ? "Exit Wall Display Overview" : "Enter Wall Display Overview (1-2m Ward View)"}
        >
          {isOverviewMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>

        {/* Light/Dark Room Toggle */}
        <button
          onClick={onToggleTheme}
          className="p-1 rounded-[2px] bg-surface-2 hover:bg-surface-3 text-text-secondary hover:text-text-primary border border-surface-border transition"
          title={theme === 'dark' ? "Switch to High-Contrast Clinical Light Mode" : "Switch to Clinical Low-Glare Dark Mode"}
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </div>
    </footer>
  );
};
