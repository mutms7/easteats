// How a few restaurants describe themselves on their own site or menu, keyed by Google place id. Google gives these
// places no cuisine, or the wrong one, so their own words fill the gap. Each entry names where the words came from.
export const SELF_DESCRIBED:Record<string,string[]>={
  // King Pot, Waterloo. kingpotwaterloo.com: "All-You-Can-Eat Hot Pot & Grill", "一品锅".
  ChIJLUfFCgDzK4gREbfxBLuShLw:['Hot pot restaurant','Grill','一品锅'],
  // KAOKAO Grill, Berkeley. Its SpotOn menu: char siu "brined with Sichuan spices", Chongqing soup noodle, milk tea.
  ChIJwbTHKkp9hYAR18ekgDc5p9U:['Barbecue restaurant','Char siu','Sichuan spices','Chongqing soup noodle','Milk tea'],
  // Swagat Hakka Street, Waterloo. swagathakkastreet.com: "vegetarian Indo-Chinese street food".
  ChIJRYaqegb3K4gRZl49Hdqi7gI:['Indo-Chinese'],
  // Chilli Chopsticks, Kitchener. Its own page: "Kitchener Indo Chinese".
  ChIJayehHrv1K4gRaAtpBrF402Q:['Indo-Chinese'],
  // Hakka Nation, Waterloo. hakkanation.ca/waterloo says "Chinese cuisine", but its menu is Indo-Chinese:
  // Manchurian, momos, paneer, butter chicken momos, gulab jamun, mango lassi.
  ChIJV3IrqAj1K4gRrBMw5gMEo4k:['Indo-Chinese']
};
export const selfDescribed=(id?:string)=>id&&Object.hasOwn(SELF_DESCRIBED,id)?SELF_DESCRIBED[id]:[];
