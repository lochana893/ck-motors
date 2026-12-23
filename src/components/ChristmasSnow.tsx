"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Festive snowfall overlay for the public homepage.
 * Shows automatically from 1 December to 6 January (visitor's local date),
 * never blocks clicks, and stays off for visitors who prefer reduced motion.
 */

type Flake = {
  x: number;
  y: number;
  size: number;
  speed: number;
  sway: number;
  phase: number;
  phaseSpeed: number;
  rotation: number;
  spin: number;
  crystal: boolean;
  alpha: number;
};

const SPRITE_SIZE = 64;

function isSnowSeason(date = new Date()) {
  const month = date.getMonth();
  const day = date.getDate();
  return month === 11 || (month === 0 && day <= 6);
}

function makeDotSprite() {
  const canvas = document.createElement("canvas");
  canvas.width = SPRITE_SIZE;
  canvas.height = SPRITE_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const c = SPRITE_SIZE / 2;
  // Faint dark halo keeps flakes visible over the light sections of the page.
  const halo = ctx.createRadialGradient(c, c, 0, c, c, c);
  halo.addColorStop(0, "rgba(15, 23, 42, 0.22)");
  halo.addColorStop(0.55, "rgba(15, 23, 42, 0.08)");
  halo.addColorStop(1, "rgba(15, 23, 42, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  const core = ctx.createRadialGradient(c, c, 0, c, c, c * 0.62);
  core.addColorStop(0, "rgba(255, 255, 255, 1)");
  core.addColorStop(0.6, "rgba(255, 255, 255, 0.9)");
  core.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.62, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}

function makeCrystalSprite() {
  const canvas = document.createElement("canvas");
  canvas.width = SPRITE_SIZE;
  canvas.height = SPRITE_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const c = SPRITE_SIZE / 2;
  const arm = SPRITE_SIZE * 0.4;
  ctx.translate(c, c);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.97)";
  ctx.lineCap = "round";
  ctx.lineWidth = 3;
  ctx.shadowColor = "rgba(15, 23, 42, 0.45)";
  ctx.shadowBlur = 4;
  for (let i = 0; i < 6; i += 1) {
    ctx.save();
    ctx.rotate((Math.PI / 3) * i);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -arm);
    ctx.moveTo(0, -arm * 0.55);
    ctx.lineTo(-arm * 0.24, -arm * 0.78);
    ctx.moveTo(0, -arm * 0.55);
    ctx.lineTo(arm * 0.24, -arm * 0.78);
    ctx.moveTo(0, -arm * 0.28);
    ctx.lineTo(-arm * 0.16, -arm * 0.42);
    ctx.moveTo(0, -arm * 0.28);
    ctx.lineTo(arm * 0.16, -arm * 0.42);
    ctx.stroke();
    ctx.restore();
  }
  return canvas;
}

function makeFlake(width: number, height: number, anywhere: boolean): Flake {
  const crystal = Math.random() < 0.22;
  const size = crystal ? 12 + Math.random() * 12 : 5 + Math.random() * 9;
  return {
    x: Math.random() * width,
    y: anywhere ? Math.random() * height : -size - Math.random() * 40,
    size,
    speed: 22 + Math.random() * 38 + size * 1.4,
    sway: 10 + Math.random() * 26,
    phase: Math.random() * Math.PI * 2,
    phaseSpeed: 0.4 + Math.random() * 0.9,
    rotation: Math.random() * Math.PI * 2,
    spin: (Math.random() - 0.5) * 0.9,
    crystal,
    alpha: 0.65 + Math.random() * 0.35,
  };
}

export default function ChristmasSnow() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Deferred so the check runs only in the browser, after hydration.
    const timer = window.setTimeout(() => setEnabled(isSnowSeason() && !reduceMotion), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const dot = makeDotSprite();
    const crystal = makeCrystalSprite();
    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let frame = 0;
    let last = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const target = Math.max(28, Math.min(130, Math.round((width * height) / 10000)));
      if (flakes.length > target) flakes = flakes.slice(0, target);
      while (flakes.length < target) flakes.push(makeFlake(width, height, true));
    };

    const draw = (time: number) => {
      const dt = last ? Math.min((time - last) / 1000, 0.05) : 0;
      last = time;
      ctx.clearRect(0, 0, width, height);
      const wind = Math.sin(time / 7000) * 12;

      for (let i = 0; i < flakes.length; i += 1) {
        const f = flakes[i];
        f.phase += f.phaseSpeed * dt;
        f.y += f.speed * dt;
        f.x += (Math.cos(f.phase) * f.sway * 0.6 + wind) * dt;
        f.rotation += f.spin * dt;

        if (f.y - f.size > height) {
          flakes[i] = makeFlake(width, height, false);
          continue;
        }
        if (f.x < -f.size) f.x = width + f.size;
        if (f.x > width + f.size) f.x = -f.size;

        const drawX = f.x + Math.sin(f.phase) * f.sway;
        ctx.globalAlpha = f.alpha;
        if (f.crystal) {
          ctx.save();
          ctx.translate(drawX, f.y);
          ctx.rotate(f.rotation);
          ctx.drawImage(crystal, -f.size / 2, -f.size / 2, f.size, f.size);
          ctx.restore();
        } else {
          ctx.drawImage(dot, drawX - f.size / 2, f.y - f.size / 2, f.size, f.size);
        }
      }
      ctx.globalAlpha = 1;
      frame = window.requestAnimationFrame(draw);
    };

    resize();
    window.addEventListener("resize", resize);
    frame = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40"
    />
  );
}
