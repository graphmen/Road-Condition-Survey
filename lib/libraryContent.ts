/** Training videos and documents. The seed copies these into app_documents. */
export const VIDEO_TUTORIALS = [
  {
    id: "vid-1",
    title: "Complete Dashboard Walkthrough",
    description: "A full end-to-end tour of the Zimbabwe Roads Condition Dashboard — covering the interactive map, asset browsing, analytics, reporting, and the document library.",
    src: "/videos/dashboard-walkthrough.webp",
    duration: "~5 min",
    chapters: [
      { time: "0:00", label: "Introduction & Overview" },
      { time: "0:30", label: "Assets & Interactive Map" },
      { time: "1:15", label: "Highways Module" },
      { time: "2:00", label: "Analytics & Charts" },
      { time: "2:45", label: "Survey & Database" },
      { time: "3:30", label: "Reports & Export" },
      { time: "4:15", label: "Documents Library" },
    ]
  }
];

export const DOCUMENT_REPOSITORY = [
  {
    id: "doc-1",
    title: "Operational Manual - Visual Road Condition & Inventory F1",
    filename: "Operational_Manual_Visual_Road_Condition_Inventory_F1.pdf",
    format: "PDF",
    category: "User Manuals",
    size: "865 KB",
    date: "2026-09-30",
    description: "Official operational field manual for visual road condition assessment, defect scoring guidelines, and asset inventory recording."
  },
  {
    id: "doc-2",
    title: "Data Dictionary for ZimRoads v11",
    filename: "Data_Dictionary_for_ZimRoads_v11.xls",
    format: "XLS",
    category: "Technical Specifications",
    size: "124 KB",
    date: "2026-09-30",
    description: "Official data dictionary specification defining attribute schemas, asset field parameters, condition codes, and database validation structures for ZimRoads."
  }
];
