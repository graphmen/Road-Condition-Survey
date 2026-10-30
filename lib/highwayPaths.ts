/** Waypoint lines for the corridors in HIGHWAY_CORRIDORS (lib/highways.ts). Coordinates are [lat, lng]. */
export const HIGHWAY_PATHS: Record<string, [number, number][]> = {
  "A1 Highway (Harare - Chirundu)": [
    [-17.8292, 31.0522],  // Harare
    [-17.3606, 30.2014],  // Chinhoyi
    [-16.8833, 29.6167],  // Karoi
    [-16.0392, 28.8475]   // Chirundu
  ],
  "A2 Highway (Harare - Mutare)": [
    [-17.8292, 31.0522],  // Harare
    [-18.1833, 31.5500],  // Marondera
    [-18.5333, 32.1167],  // Rusape
    [-18.9667, 32.6333]   // Mutare
  ],
  "A3 Highway (Harare - Bulawayo)": [
    [-17.8292, 31.0522],  // Harare
    [-18.0833, 30.4500],  // Chegutu
    [-18.9167, 29.8167],  // Kwekwe
    [-19.4500, 29.8167],  // Gweru
    [-20.1500, 28.5833]   // Bulawayo
  ],
  "A4 Highway (Bulawayo - Beitbridge)": [
    [-20.1500, 28.5833],  // Bulawayo
    [-20.9333, 29.0167],  // Gwanda
    [-21.0667, 29.3667],  // West Nicholson
    [-22.2178, 30.0000]   // Beitbridge
  ],
  "A5 Highway (Bulawayo - Plumtree)": [
    [-20.1500, 28.5833],  // Bulawayo
    [-20.3833, 28.3500],  // Figtree
    [-20.4833, 27.8167]   // Plumtree
  ]
};
