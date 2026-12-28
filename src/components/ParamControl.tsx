import React, { useEffect, useState } from 'react';
import { Minus, Pause, Play, Plus } from 'lucide-react';

export interface CustomParamState {
  value: number;
  min: number;
  max: number;
  speed: number;
  playing: boolean;
}

export const DEFAULT_CUSTOM_PARAM: CustomParamState = {
  value: 1,
  min: -5,
  max: 5,
  speed: 1,
  playing: false,
};

interface ParamControlProps {
  name: string;
  state: CustomParamState;
  onChangeValue: (name: string, value: number) => void;
  onChangeRange: (name: string, min: number, max: number) => void;
  onTogglePlay: (name: string) => void;
  onChangeSpeed: (name: string, speed: number) => void;
}

export const ParamControl: React.FC<ParamControlProps> = ({
  name,
  state,
  onChangeValue,
  onChangeRange,
  onTogglePlay,
  onChangeSpeed,
}) => {
  const [minInput, setMinInput] = useState<string>(() =>
    Number(state.min.toFixed(3)).toString()
  );
  const [maxInput, setMaxInput] = useState<string>(() =>
    Number(state.max.toFixed(3)).toString()
  );

  useEffect(() => {
    setMinInput(Number(state.min.toFixed(3)).toString());
  }, [state.min]);

  useEffect(() => {
    setMaxInput(Number(state.max.toFixed(3)).toString());
  }, [state.max]);

  const span = Math.max(1e-6, state.max - state.min);
  const step = Math.max(0.01, Number((span / 100).toPrecision(1)));
  const sliderStep = Math.max(0.001, Number((span / 1000).toPrecision(1)));
  const clampedValue = Math.max(state.min, Math.min(state.max, state.value));
  const inputId = `param-input-${name}`;

  const presets = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
    const value = Number((state.min + frac * span).toFixed(span < 1 ? 3 : 2));
    return { label: Number(value.toFixed(2)).toString(), value };
  });

  const handleMinChange = (raw: string) => {
    setMinInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v < state.max) {
      onChangeRange(name, v, state.max);
    }
  };

  const handleMaxChange = (raw: string) => {
    setMaxInput(raw);
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v > state.min) {
      onChangeRange(name, state.min, v);
    }
  };

  return (
    <div className="border-b border-slate-200 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="font-mono text-xs font-semibold text-slate-800 truncate"
        >
          {name}
        </label>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={`Decrease ${name}`}
            onClick={() =>
              onChangeValue(
                name,
                Math.max(state.min, Number((state.value - step).toFixed(3)))
              )
            }
            className="border border-slate-200 bg-white p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <Minus className="h-3 w-3" />
          </button>
          <input
            id={inputId}
            type="number"
            step={step}
            min={state.min}
            max={state.max}
            value={state.value}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) {
                onChangeValue(name, Math.max(state.min, Math.min(state.max, v)));
              }
            }}
            className="w-20 lg:w-16 border border-slate-200 bg-white px-1.5 py-0.5 text-right font-mono text-[11px] font-semibold tabular-nums text-slate-900 focus:border-sky-600 focus:outline-none"
          />
          <button
            type="button"
            aria-label={`Increase ${name}`}
            onClick={() =>
              onChangeValue(
                name,
                Math.min(state.max, Number((state.value + step).toFixed(3)))
              )
            }
            className="border border-slate-200 bg-white p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      </div>

      <input
        type="range"
        aria-label={`${name} slider`}
        min={state.min}
        max={state.max}
        step={sliderStep}
        value={clampedValue}
        onChange={(e) => onChangeValue(name, parseFloat(e.target.value))}
        className="mt-2 h-1.5 w-full cursor-pointer appearance-none bg-slate-200"
      />

      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
          <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
            min
          </span>
          <input
            type="number"
            step="0.5"
            aria-label={`${name} min`}
            value={minInput}
            onChange={(e) => handleMinChange(e.target.value)}
            className="min-w-0 flex-1 bg-transparent px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
          />
        </label>
        <label className="flex items-center border border-slate-200 bg-white focus-within:border-sky-600">
          <span className="border-r border-slate-100 px-1.5 font-mono text-[10px] text-slate-500 whitespace-nowrap select-none">
            max
          </span>
          <input
            type="number"
            step="0.5"
            aria-label={`${name} max`}
            value={maxInput}
            onChange={(e) => handleMaxChange(e.target.value)}
            className="min-w-0 flex-1 bg-transparent px-1.5 py-0.5 text-right font-mono text-[11px] tabular-nums text-slate-900 focus:outline-none"
          />
        </label>
      </div>

      <div className="mt-1.5 grid grid-cols-5 border border-slate-200 bg-white">
        {presets.map((preset, idx) => {
          const isSelected =
            Math.abs(state.value - preset.value) < Math.max(0.01, span * 0.01);
          return (
            <button
              key={`${idx}-${preset.label}`}
              type="button"
              onClick={() => onChangeValue(name, preset.value)}
              className={`py-0.5 font-mono text-[10px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                idx > 0 ? 'border-l border-slate-200' : ''
              } ${
                isSelected
                  ? 'bg-sky-600 font-semibold text-white'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={() => onTogglePlay(name)}
          className={`flex flex-1 items-center justify-center gap-1.5 border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            state.playing
              ? 'border-amber-600 bg-amber-50 text-amber-800'
              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
          }`}
        >
          {state.playing ? (
            <>
              <Pause className="h-3 w-3" />
              <span>Pause {name}</span>
            </>
          ) : (
            <>
              <Play className="h-3 w-3" />
              <span>Play {name}</span>
            </>
          )}
        </button>

        <div className="flex border border-slate-200 bg-white">
          {[0.5, 1, 2].map((spd, idx) => (
            <button
              key={spd}
              type="button"
              onClick={() => onChangeSpeed(name, spd)}
              className={`px-1.5 py-1 font-mono text-[10px] tabular-nums cursor-pointer ${
                idx > 0 ? 'border-l border-slate-200' : ''
              } ${
                state.speed === spd
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {spd}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
