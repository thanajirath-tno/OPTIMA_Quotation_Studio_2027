"use client";

import { useRef, useState, type InputHTMLAttributes } from "react";
import { boundedNumber, formatInputNumber, formatNumberDraft } from "../lib/number-format";

type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange" | "min" | "max"> & {
  value: number | null;
  onValueChange: (value: number) => void;
  onEmpty?: () => void;
  min?: number;
  max?: number;
  integer?: boolean;
  fractionDigits?: number;
  minimumFractionDigits?: number;
};

export default function NumberInput({ value, onValueChange, onEmpty, min, max, integer = false, fractionDigits = 2, minimumFractionDigits = 0, className = "", onFocus, onBlur, onKeyDown, ...props }: NumberInputProps) {
  const format = (n:number) => formatInputNumber(n, minimumFractionDigits,minimumFractionDigits?Math.max(minimumFractionDigits,fractionDigits):12);
  const [focused, setFocused] = useState(false);
  const edited = useRef(false);
  const normalize = (next: number) => integer ? Math.round(boundedNumber(next, min, max)) : Math.round((boundedNumber(next, min, max) + Number.EPSILON) * 10 ** fractionDigits) / 10 ** fractionDigits;
  const [display, setDisplay] = useState(() => value === null ? "" : format(value));
  const renderedValue = focused ? display : value === null ? "" : format(value);

  return <input
    {...props}
    type="text"
    inputMode={integer ? "numeric" : "decimal"}
    role="spinbutton"
    aria-valuemin={min}
    aria-valuemax={max}
    aria-valuenow={value === null ? undefined : Number.isFinite(value) ? value : 0}
    className={`numeric-input ${className}`.trim()}
    value={renderedValue}
    onKeyDown={(event) => {
      onKeyDown?.(event);
      if (event.defaultPrevented || props.readOnly || props.disabled || event.altKey || event.ctrlKey || event.metaKey || !["ArrowUp","ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const step = Number(props.step);
      const increment = Number.isFinite(step) && step > 0 ? step : 1;
      const current = focused ? Number(display.replace(/,/g,"")) : value ?? 0;
      const next = normalize(current + (event.key === "ArrowUp" ? increment : -increment));
      edited.current = true;
      event.currentTarget.setCustomValidity("");
      setDisplay(format(next));
      onValueChange(next);
    }}
    onFocus={(event) => {
      edited.current = false;
      event.currentTarget.setCustomValidity("");
      setDisplay(value === null ? "" : format(value));
      setFocused(true);
      onFocus?.(event);
    }}
    onChange={(event) => {
      const input = event.target;
      const prefix = input.value.slice(0, input.selectionStart ?? input.value.length).replace(/,/g, "");
      const cursorCharacters = prefix.startsWith(".") ? prefix.length + 1 : prefix.replace(/^0+(?=\d)/, "").length;
      const updateDisplay = (nextDisplay: string) => {
        setDisplay(nextDisplay);
        window.requestAnimationFrame(() => {
          if (document.activeElement !== input) return;
          let index = 0, count = 0;
          while (index < nextDisplay.length && count < cursorCharacters) { if (nextDisplay[index] !== ",") count++; index++; }
          input.setSelectionRange(index, index);
        });
      };
      const raw = input.value.replace(/,/g, "").trim();
      if (raw === "") {
        edited.current = true;
        input.setCustomValidity("");
        updateDisplay("");
        if (onEmpty) onEmpty(); else onValueChange(boundedNumber(0, min, max));
        return;
      }
      if (!(integer ? /^\d*$/ : /^\d*\.?\d*$/).test(raw)) { input.setCustomValidity("Enter a valid non-negative number."); input.reportValidity(); return; }
      if ((raw.split(".")[1]?.length ?? 0) > fractionDigits) { input.setCustomValidity(`Maximum ${fractionDigits} decimal places.`); input.reportValidity(); return; }
      if (!Number.isFinite(Number(raw)) || Number(raw) > Number.MAX_SAFE_INTEGER) { input.setCustomValidity("Number exceeds the supported range."); input.reportValidity(); return; }
      input.setCustomValidity("");
      edited.current = true;
      const next = normalize(Number(raw));
      if (max !== undefined && Number(raw) > max) {
        updateDisplay(format(next));
      } else {
        updateDisplay(formatNumberDraft(raw));
      }
      onValueChange(next);
    }}
    onBlur={(event) => {
      setFocused(false);
      event.currentTarget.setCustomValidity("");
      if (!edited.current) { event.currentTarget.setCustomValidity(""); onBlur?.(event); return; }
      if (renderedValue.trim() === "" && onEmpty) { setDisplay(""); onEmpty(); onBlur?.(event); return; }
      const next = normalize(Number(renderedValue.replace(/,/g, "")));
      setDisplay(format(next));
      onValueChange(next);
      onBlur?.(event);
    }}
  />;
}
