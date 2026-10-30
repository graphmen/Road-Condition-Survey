export const ZIM_PROVINCES_DISTRICTS: Record<string, string[]> = {
  Harare: ["Harare", "Chitungwiza", "Epworth"],
  Bulawayo: ["Bulawayo"],
  Manicaland: ["Mutare", "Chimanimani", "Chipinge", "Makoni", "Mutasa", "Nyanga", "Buhera"],
  "Mashonaland Central": ["Bindura", "Centenary", "Guruve", "Mt Darwin", "Mazowe", "Mukumbura", "Mbire", "Rushinga"],
  "Mashonaland East": ["Marondera", "Goromonzi", "Murewa", "Mutoko", "Mudzi", "Sekes", "Chikomba", "Wedza", "UMP", "Makoni"],
  "Mashonaland West": ["Chinhoyi", "Kadoma", "Chegutu", "Kariba", "Makonde", "Hurungwe", "Zvimba", "Sanyati"],
  Masvingo: ["Masvingo", "Chiredzi", "Chivi", "Gutu", "Mwenezi", "Bikita", "Zaka"],
  "Matabeleland North": ["Lupane", "Binga", "Bubi", "Hwange", "Nkayi", "Tsholotsho", "Umguza"],
  "Matabeleland South": ["Gwanda", "Beitbridge", "Bulilima", "Mangwe", "Insiza", "Matobo", "Umzingwane"],
  Midlands: ["Gweru", "Kwekwe", "Gokwe North", "Gokwe South", "Mberengwa", "Shurugwi", "Zvishavane", "Chirumhanzu"],
};

/** The list that used to live in UserManagementPanel. The seed unions it with ZIM_PROVINCES_DISTRICTS. */
export const PANEL_DISTRICTS_BY_PROVINCE: Record<string, string[]> = {
  Harare: ["Harare", "Chitungwiza", "Epworth"],
  Bulawayo: ["Bulawayo"],
  Manicaland: ["Buhera", "Chimanimani", "Chipinge", "Makoni", "Mutare", "Mutasa", "Nyanga"],
  "Mashonaland West": ["Chegutu", "Hurungwe", "Kariba", "Makonde", "Mhondoro-Ngezi", "Sanyati", "Zvimba"],
  "Mashonaland East": ["Chikomba", "Goromonzi", "Marondera", "Mudzi", "Murehwa", "Mutoko", "Sekey", "Urumbo"],
  Masvingo: ["Bikita", "Chiredzi", "Chivi", "Gutu", "Masvingo", "Mwenezi", "Zaka"],
  Midlands: ["Chirumhanzu", "Gweru", "Gokwe North", "Gokwe South", "Kwekwe", "Mberengwa", "Shurugwi", "Zvishavane"],
  "Matabeleland South": ["Beitbridge", "Bulilima", "Gwanda", "Insiza", "Matobo", "Mangwe", "Umzingwane"]
};
