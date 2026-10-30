"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/authClient";

export type ReferenceHighway = { id: string; name: string; color: string; km: number };

export type ReferenceVideo = {
  id: string;
  title: string;
  description: string;
  src: string;
  duration: string;
  chapters: { time: string; label: string }[];
};

export type ReferenceDocument = {
  id: string;
  title: string;
  filename: string;
  format: string;
  category: string;
  size: string;
  date: string;
  description: string;
};

export type ReferenceState = {
  status: "loading" | "ready" | "error";
  error: string;
  provinces: string[];
  districtsByProvince: Record<string, string[]>;
  highways: ReferenceHighway[];
  videos: ReferenceVideo[];
  documents: ReferenceDocument[];
};

const empty: ReferenceState = {
  status: "loading",
  error: "",
  provinces: [],
  districtsByProvince: {},
  highways: [],
  videos: [],
  documents: [],
};

let memory: ReferenceState | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<(state: ReferenceState) => void>();

function publish(state: ReferenceState) {
  memory = state;
  listeners.forEach((listener) => listener(state));
}

async function loadReference() {
  const response = await authFetch("/api/reference");
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || "Reference data is unavailable right now.");
  }
  const districtsByProvince: Record<string, string[]> = {};
  for (const row of body.districts || []) {
    const list = districtsByProvince[row.province] || [];
    list.push(row.name);
    districtsByProvince[row.province] = list;
  }
  const videos = (body.documents || [])
    .filter((row: { kind: string }) => row.kind === "video")
    .map((row: { id: string; title: string; description?: string; url?: string; details?: { duration?: string; chapters?: { time: string; label: string }[] } }) => ({
      id: row.id,
      title: row.title,
      description: row.description || "",
      src: row.url || "",
      duration: row.details?.duration || "",
      chapters: row.details?.chapters || [],
    }));
  const documents = (body.documents || [])
    .filter((row: { kind: string }) => row.kind === "document")
    .map((row: { id: string; title: string; description?: string; url?: string; category?: string; details?: { filename?: string; format?: string; size?: string; date?: string } }) => ({
      id: row.id,
      title: row.title,
      filename: row.details?.filename || row.url || "",
      format: row.details?.format || "",
      category: row.category || "",
      size: row.details?.size || "",
      date: row.details?.date || "",
      description: row.description || "",
    }));
  publish({
    status: "ready",
    error: "",
    provinces: (body.provinces || []).map((row: { name: string }) => row.name),
    districtsByProvince,
    highways: body.highways || [],
    videos,
    documents,
  });
}

function ensureLoaded() {
  if (memory?.status === "ready" || inflight) return;
  inflight = loadReference()
    .catch((error: unknown) => {
      publish({
        ...empty,
        status: "error",
        error: error instanceof Error ? error.message : "Reference data is unavailable right now.",
      });
    })
    .finally(() => {
      inflight = null;
    });
}

/** Loads provinces, districts, highways, videos, and documents once per browser session. */
export function useReferenceData(): ReferenceState {
  const [state, setState] = useState<ReferenceState>(memory || empty);
  useEffect(() => {
    listeners.add(setState);
    if (memory) setState(memory);
    ensureLoaded();
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return state;
}
