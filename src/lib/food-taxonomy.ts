import type {Restaurant} from './contracts.ts';
import {selfDescribed} from './self-described.ts';

// Product groups, kept separate from cultural/regional cuisine labels.
// Google Places also distinguishes dish-based types (sushi, ramen, barbecue)
// from cuisines. Neither a cuisine nor a search-result membership proves a dish.
export const FOOD_TYPES = [
  {id:'sushi',label:'Sushi'}, {id:'noodles',label:'Noodles'}, {id:'hot-pot',label:'Hot pot'},
  {id:'rice',label:'Rice'}, {id:'dumplings',label:'Dumplings'}, {id:'bbq',label:'BBQ'},
  {id:'fried-chicken',label:'Fried chicken'}, {id:'seafood',label:'Seafood'},
  {id:'soup',label:'Soup'}, {id:'desserts',label:'Desserts'}, {id:'bubble-tea',label:'Bubble tea'}
] as const;
export type FoodType = typeof FOOD_TYPES[number]['id'];
export const CUISINES = ['Chinese','Korean','Japanese','Vietnamese','Thai','Taiwanese','Mongolian','Tibetan','Fusion'] as const;
type Definition = {id:string;aliases:string[];foodType?:FoodType;cuisine?:string};
// Regional Chinese styles. Searching one needs that region's own evidence, so "Sichuan" doesn't list every Chinese place.
const regionDefinitions:Definition[] = [
  {id:'sichuan',aliases:['sichuan','szechuan','chengdu','chongqing','dan dan','mapo','川菜','四川','重庆','重慶']},
  {id:'cantonese',aliases:['cantonese','hong kong','guangdong','yum cha','char siu','siu mei','roast duck','粤菜','粵菜','港式','茶餐厅','茶餐廳','冰室','cha chaan teng']},
  {id:'hunan',aliases:['hunan','湘菜','湖南']},
  {id:'hakka',aliases:['hakka','客家']},
  {id:'shanghainese',aliases:['shanghainese','shanghai','上海']},
  {id:'uyghur',aliases:['uyghur','uighur','xinjiang','新疆']}
];
const cuisineDefinitions:Definition[] = [
  {id:'Chinese',aliases:['chinese','shaanxi','中餐','中式','中国菜','中國菜','중식',...regionDefinitions.flatMap(def=>def.aliases)]},
  {id:'Korean',aliases:['korean','korea','seoul','한국','한식','韩国','韓國','韓式','韩式']},
  {id:'Japanese',aliases:['japanese','japan','日本料理','日本食','和食','日式','일식']},
  {id:'Vietnamese',aliases:['vietnamese','viet','vietnam','saigon','hanoi','ha noi','越南','베트남','việt']},
  {id:'Thai',aliases:['thai','thailand','泰式','泰国','泰國','タイ料理','อาหารไทย']},
  {id:'Taiwanese',aliases:['taiwanese','taiwan','台灣','台湾','臺灣','台式','臺式']},
  {id:'Mongolian',aliases:['mongolian','mongolia','蒙古']},
  {id:'Tibetan',aliases:['tibetan','tibet','西藏','藏餐']},
  {id:'Fusion',aliases:['fusion','퓨전','創作料理','创作料理']}
];
const foodDefinitions:Definition[] = [
  {id:'sushi',aliases:['sushi','makis','maki','nigiri','sashimi','omakase','寿司','壽司','すし','스시','초밥'],cuisine:'Japanese'},
  {id:'noodles',aliases:['noodle','noodles','yakisoba','vermicelli','lo mein','chow mein','chow fun','lamian','japchae','laksa','拉面','拉麵','米粉','河粉','炒面','炒麵','面馆','麵館','국수','ก๋วยเตี๋ยว']},
  {id:'hot-pot',aliases:['hot pot','hot pots','hotpot','hotpots','shabu shabu','huo guo','huoguo','sukiyaki','malatang','mala tang','火锅','火鍋','麻辣烫','麻辣燙','しゃぶしゃぶ','샤브샤브']},
  {id:'rice',aliases:['rice','fried rice','rice bowl','rice bowls','donburi','onigiri','congee','粥','炒飯','炒饭','丼','주먹밥']},
  {id:'dumplings',aliases:['dumpling','dumplings','soup dumpling','soup dumplings','baozi','pan fried bun','pan fried buns','sheng jian bao','gyoza','jiaozi','wonton','wontons','mandu','momo','momos','xiao long bao','xiaolongbao','dim sum','饺子','餃子','小笼包','小籠包','包子','生煎','点心','點心','만두']},
  {id:'bbq',aliases:['bbq','barbecue','barbeque','barbecued','grill','grilled','yakiniku','yakitori','烧烤','燒烤','烤肉','焼肉','焼き鳥','바비큐']},
  {id:'fried-chicken',aliases:['fried chicken','karaage','chikin','唐揚げ','炸鸡','炸雞','치킨']},
  {id:'seafood',aliases:['seafood','海鲜','海鮮','해산물']},
  {id:'soup',aliases:['soup','soups','汤','湯','국밥']},
  {id:'desserts',aliases:['dessert','desserts','ice cream','bingsu','kakigori','mochi','甜品','甜点','甜點','빙수']},
  {id:'bubble-tea',aliases:['bubble tea','boba','milk tea','珍珠奶茶','奶茶','버블티']}
];
// Specific dishes are additional constraints: ramen is noodles, but pho is not ramen.
const dishDefinitions:Definition[] = [
  {id:'ramen',aliases:['ramen','ramens','ラーメン'],foodType:'noodles',cuisine:'Japanese'},
  {id:'pho',aliases:['pho','phở','越南河粉'],foodType:'noodles',cuisine:'Vietnamese'},
  {id:'udon',aliases:['udon','うどん','乌冬','烏冬','우동'],foodType:'noodles',cuisine:'Japanese'},
  {id:'soba',aliases:['soba','そば','蕎麦'],foodType:'noodles',cuisine:'Japanese'},
  {id:'ramyeon',aliases:['ramyeon','ramyun','라면'],foodType:'noodles',cuisine:'Korean'},
  {id:'naengmyeon',aliases:['naengmyeon','냉면'],foodType:'noodles',cuisine:'Korean'},
  {id:'pad-thai',aliases:['pad thai','phat thai','ผัดไทย'],foodType:'noodles',cuisine:'Thai'},
  {id:'bibimbap',aliases:['bibimbap','비빔밥'],foodType:'rice',cuisine:'Korean'},
  {id:'gyoza',aliases:['gyoza','餃子'],foodType:'dumplings'},
  {id:'dim-sum',aliases:['dim sum','点心','點心'],foodType:'dumplings',cuisine:'Chinese'},
  {id:'bulgogi',aliases:['bulgogi','불고기'],foodType:'bbq',cuisine:'Korean'},
  {id:'galbi',aliases:['galbi','kalbi','갈비'],foodType:'bbq',cuisine:'Korean'},
  {id:'samgyeopsal',aliases:['samgyeopsal','samgyupsal','삼겹살'],foodType:'bbq',cuisine:'Korean'},
  {id:'tteokbokki',aliases:['tteokbokki','topokki','ddukbokki','tteokbokki','떡볶이'],cuisine:'Korean'},
  {id:'kimbap',aliases:['kimbap','gimbap','김밥'],foodType:'rice',cuisine:'Korean'},
  {id:'sundubu',aliases:['sundubu','soondubu','순두부'],foodType:'soup',cuisine:'Korean'},
  {id:'jjajangmyeon',aliases:['jjajangmyeon','jajangmyeon','짜장면'],foodType:'noodles',cuisine:'Korean'},
  {id:'bingsu',aliases:['bingsu','빙수'],foodType:'desserts',cuisine:'Korean'},
  {id:'katsu',aliases:['katsu','tonkatsu','donkatsu','donkasu','とんかつ','돈까스','돈가스'],cuisine:'Japanese'},
  {id:'tempura',aliases:['tempura','天ぷら'],cuisine:'Japanese'},
  {id:'mochi',aliases:['mochi','餅','もち'],foodType:'desserts',cuisine:'Japanese'},
  {id:'teppanyaki',aliases:['teppanyaki','teppan','hibachi','鐵板','铁板','鉄板焼'],foodType:'bbq'},
  {id:'banh-mi',aliases:['banh mi','banhmi','bánh mì'],cuisine:'Vietnamese'},
  {id:'bun-bo-hue',aliases:['bun bo hue','bún bò huế'],foodType:'noodles',cuisine:'Vietnamese'},
  {id:'com-tam',aliases:['com tam','cơm tấm'],foodType:'rice',cuisine:'Vietnamese'},
  {id:'tom-yum',aliases:['tom yum','tom yam','ต้มยำ'],foodType:'soup',cuisine:'Thai'},
  {id:'khao-soi',aliases:['khao soi','ข้าวซอย'],foodType:'noodles',cuisine:'Thai'},
  {id:'pad-see-ew',aliases:['pad see ew','pad si ew','ผัดซีอิ๊ว'],foodType:'noodles',cuisine:'Thai'},
  {id:'congee',aliases:['congee','jook','粥'],foodType:'rice'},
  {id:'hand-pulled',aliases:['hand pulled','hand pulled noodles','lamian','la mian','lanzhou','biang biang','knife cut','dao xiao mian','刀削面','刀削麵'],foodType:'noodles',cuisine:'Chinese'},
  {id:'skewers',aliases:['skewer','skewers','chuan','kushiyaki','烤串','串串'],foodType:'bbq'}
];
// A style of meal or a technique, not one item on a menu: a dumpling house isn't a dim sum answer, and Panda Express
// isn't a hand-pulled noodle answer, so these are never guessed.
const NEVER_GUESSED_DISHES=new Set(['dim-sum','hand-pulled','skewers','congee','teppanyaki']);
// Cafes, bakeries, tea and dessert shops and other one-thing places are never guessed to serve a meal dish.
const SPECIALIST=/caf[eé]|bakery|bakeshop|dessert|\btea\b|coffee|juice|fruit|hot ?dog|snack|sandwich|\bdeli\b|poke|bubble|bingsu/i;
const INDO_CHINESE=/\b(?:indo|indo chinese|indian chinese|desi chinese|indian|pakistani|nepalese|nepali|bangladeshi|sri lankan|chettinad|kerala|tandoor|masala)\b/;
const AMBIGUOUS_CUISINE_FOODS=new Set<FoodType>(['hot-pot','dumplings','bubble-tea']);
// The script of a place's own name says something about its cuisine; Han characters alone don't (Chinese or Japanese).
const scriptCuisines=(name:string)=>[/\p{Script=Hangul}/u.test(name)?'Korean':'',/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name)?'Japanese':'',/\p{Script=Thai}/u.test(name)?'Thai':''].filter(Boolean);
const normalize=(value:string)=>value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/([\p{L}])([0-9])/gu,'$1 $2').replace(/([0-9])([\p{L}])/gu,'$1 $2').replace(/[^\p{L}\p{N}]+/gu,' ').replace(/\s+/g,' ').trim();
const nonLatin=(value:string)=>/[^a-z0-9 ]/.test(value);
const contains=(text:string,phrase:string)=>nonLatin(phrase)?text.includes(phrase):` ${text} `.includes(` ${phrase} `);
const forms=(definition:Definition)=>[...new Set([definition.id,...definition.aliases].map(normalize))];
const allDefinitions=[...cuisineDefinitions,...foodDefinitions,...dishDefinitions];
const dishById=new Map(dishDefinitions.map(def=>[def.id,def]));
const oneEdit=(left:string,right:string)=>{
  if(left===right)return true;
  if(Math.abs(left.length-right.length)>1)return false;
  if(left.length===right.length){const differences=[...left].map((letter,index)=>letter===right[index]?-1:index).filter(index=>index>=0);if(differences.length===2&&differences[1]===differences[0]+1&&left[differences[0]]===right[differences[1]]&&left[differences[1]]===right[differences[0]])return true;}
  let i=0,j=0,edits=0;
  while(i<left.length&&j<right.length){if(left[i]===right[j]){i++;j++;continue;}if(++edits>1)return false;if(left.length>=right.length)i++;if(right.length>=left.length)j++;}
  return edits+(left.length-i)+(right.length-j)<=1;
};
function correctQuery(query:string){
  const known=[...new Set(allDefinitions.flatMap(forms).filter(word=>/^[a-z]{4,}$/.test(word)))];
  return normalize(query).split(' ').map(word=>{
    if(word.length<4||!/^[a-z]+$/.test(word)||known.includes(word))return word;
    const matches=known.filter(alias=>oneEdit(word,alias));
    const ids=new Set(matches.flatMap(alias=>allDefinitions.filter(def=>forms(def).includes(alias)).map(def=>def.foodType??def.id)));
    return ids.size===1?matches[0]:word;
  }).join(' ');
}
const withoutRiceLookalikes=(text:string)=>text.replace(/\brice (?=(?:noodles?|paper|cakes?|hot ?dogs?|dogs?|rolls?|wine)\b)/g,'');
function scan(text:string,definitions:Definition[]){return definitions.filter(def=>forms(def).some(alias=>contains(text,alias)));}

// Only positive serving evidence classifies food. Poor taste is still evidence of
// the dish, but absence, comparisons and hypothetical requests are not.
export function positiveFoodText(value:string):string {
  return value.replace(/\b(?:unlike|compared (?:to|with))\b[^,]*,\s*/giu,'').split(/[.!?;]|\b(?:but|however|whereas)\b/iu).filter(clause=>{
    const text=normalize(clause);
    return !/\b(?:no|without|never|wish|wished|elsewhere|instead|used to)\b/.test(text)
      && !/\b(?:not|don t|doesn t|didn t|isn t|aren t|wasn t|weren t|stopped|stop|next door|other restaurant)\b/.test(text);
  }).join(' ');
}
export function hasPositiveFoodMention(quote:string,tag:string):boolean{return contains(normalize(positiveFoodText(quote)),normalize(tag));}

type ClassifiedInput=Pick<Restaurant,'name'|'cuisines'|'features'> & {id?:string;foodTypes?:string[];listingCategories?:string[]};
// What the listing says about itself: Google's categories plus the restaurant's own words where we have them.
const listingWords=(restaurant:ClassifiedInput)=>[...(restaurant.listingCategories??[]),...selfDescribed(restaurant.id)];
function validatedTags(restaurant:ClassifiedInput,tags:string[]){
  const features=restaurant.features;
  const evidence=(features?.evidence??[]).filter(item=>item.aspect==='food'||item.aspect==='fusion').map(item=>positiveFoodText(item.text));
  return tags.filter(tag=>!features?.evidence.length||evidence.some(quote=>contains(normalize(quote),normalize(tag))));
}
function cuisineSources(restaurant:ClassifiedInput){
  return normalize([restaurant.name,...restaurant.cuisines,...listingWords(restaurant),...validatedTags(restaurant,restaurant.features?.cuisines??[])].join(' '));
}
function sources(restaurant:ClassifiedInput){
  const features=restaurant.features;
  const evidence=(features?.evidence??[]).filter(item=>item.aspect==='food'||item.aspect==='fusion').map(item=>positiveFoodText(item.text));
  const tags=validatedTags(restaurant,[...(features?.cuisines??[]),...(features?.dishes??[])]);
  return normalize([restaurant.name,...restaurant.cuisines,...listingWords(restaurant),...tags,...evidence].join(' '));
}
export function classifyRestaurant(restaurant:ClassifiedInput):{cuisines:string[];foodTypes:FoodType[]} {
  let text=sources(restaurant);
  // Rice noodles, rice paper, rice cakes and rice hot dogs do not establish a rice-dish offering.
  text=withoutRiceLookalikes(text);
  const foods=scan(text,foodDefinitions),dishes=scan(text,dishDefinitions);
  const cuisineText=withoutRiceLookalikes(cuisineSources(restaurant));
  const cuisines=new Set([...scan(cuisineText,cuisineDefinitions).map(def=>def.id),...scriptCuisines(restaurant.name)]);
  // A listing that names no cuisine but is built around a dish ("Pho 99", "Sushi House") belongs to that dish's cuisine.
  if(![...cuisines].some(cuisine=>cuisine!=='Fusion'))for(const def of [...scan(cuisineText,dishDefinitions),...scan(cuisineText,foodDefinitions)])if(def.cuisine)cuisines.add(def.cuisine);
  if(restaurant.features?.fusion)cuisines.add('Fusion');
  // Indo-Chinese places (Hakka chilli chicken, Manchurian) are their own cuisine, so a Chinese search leaves them out.
  if(INDO_CHINESE.test(cuisineText))cuisines.delete('Chinese');
  const foodTypes=new Set<FoodType>(foods.map(def=>def.id as FoodType));
  for(const def of dishes)if(def.foodType)foodTypes.add(def.foodType);
  // Korean chicken shops ("Chicken Plus", "Kim's Kitchen (Halal Chicken)") are fried chicken places.
  if(cuisines.has('Korean')&&contains(cuisineText,'chicken'))foodTypes.add('fried-chicken');
  // Stored listing food types are recomputed from the listing above, so a rule fixed later (rice hot dogs aren't rice)
  // applies to places saved before it. Review-derived food types still count.
  for(const id of restaurant.features?.foodTypes??[])if(FOOD_TYPES.some(type=>type.id===id))foodTypes.add(id as FoodType);
  return {cuisines:[...cuisines],foodTypes:[...foodTypes]};
}
export function hasAsianDishEvidence(restaurant:ClassifiedInput):boolean {
  const text=sources(restaurant);
  return scan(text,dishDefinitions).length>0||scan(text,foodDefinitions).some(def=>def.id==='sushi'||def.id==='bubble-tea'||def.id==='hot-pot')
    ||['gyoza','jiaozi','mandu','xiaolongbao','xiao long bao','shabu shabu','yakiniku','yakitori','karaage','bingsu','kakigori','lamian','japchae','寿司','壽司','拉面','拉麵','火锅','火鍋','饺子','餃子','小笼包','小籠包','냉면','국수'].some(alias=>contains(text,normalize(alias)));
}

const ignoredQueryWords=new Set('a an and the of for with in near me nearby around restaurant restaurants food foods place places spot spots joint shop shops best good great top popular local authentic delicious tasty yummy spicy handmade style dish dishes meal meals lunch dinner eat eats eating cuisine cuisines serving find asian east southeast'.split(' '));
export function restaurantSearchIntent(query:string){
  let remaining=correctQuery(query);
  const cuisines=scan(remaining,cuisineDefinitions).map(def=>def.id);
  const regions=scan(remaining,regionDefinitions).map(def=>def.id);
  const foods=scan(remaining,foodDefinitions).map(def=>def.id as FoodType);
  const dishes=scan(remaining,dishDefinitions);
  const namedFoods=[...foods];
  for(const def of dishes)if(def.foodType)foods.push(def.foodType);
  // "Beef noodle soup" and "noodle soup" are noodle dishes; most noodle shops never write the word soup.
  if(foods.includes('noodles')){foods.splice(0,foods.length,...foods.filter(food=>food!=='soup'));namedFoods.splice(0,namedFoods.length,...namedFoods.filter(food=>food!=='soup'));}
  for(const alias of [...new Set(allDefinitions.flatMap(forms))].sort((a,b)=>b.length-a.length)){
    if(!contains(remaining,alias))continue;
    remaining=nonLatin(alias)?remaining.split(alias).join(' '):` ${remaining} `.split(` ${alias} `).join(' ').trim();
  }
  const nameTokens=remaining.split(/\s+/).filter(word=>word&&!ignoredQueryWords.has(word));
  return {kind:(cuisines.length||foods.length||dishes.length)?nameTokens.length?'mixed':'food':nameTokens.length?'name':'browse',cuisines:[...new Set(cuisines)],regions:[...new Set(regions)],foodTypes:[...new Set(foods)],namedFoodTypes:[...new Set(namedFoods)],dishes:dishes.map(def=>def.id),nameTokens} as const;
}
type SearchInput={query?:string;cuisine?:string;foodType?:string};
type SearchMatch={cuisineConfirmed:boolean;dishGuessed:boolean;nameHit:boolean};
// The one place that decides whether a restaurant answers a search. Anything that contradicts the search
// (another cuisine, another dish, a missing food) is left out; a weaker answer is kept and ranked lower.
function searchMatch(restaurant:ClassifiedInput,input:SearchInput):SearchMatch|null {
  const classification=classifyRestaurant(restaurant),intent=restaurantSearchIntent(input.query??'');
  const explicitCuisine=restaurantSearchIntent(input.cuisine??'');
  const explicitFood=restaurantSearchIntent(input.foodType??'');
  const foodTypes=[...intent.foodTypes,...explicitFood.foodTypes],dishes=[...intent.dishes,...explicitFood.dishes];
  // A cuisine typed alongside a food that is East Asian whatever the cuisine ("Chinese hot pot") can't rule out a
  // place whose listing names no cuisine at all; confirmed cuisines rank first. A place listed under a different
  // cuisine is still left out, and so is any place for a cuisine-only search, a generic food ("Korean BBQ" doesn't
  // bring in every grill) or the cuisine filter.
  const namedFoodTypes=[...intent.namedFoodTypes,...explicitFood.namedFoodTypes];
  const cuisineUnknown=foodTypes.length>0&&foodTypes.every(type=>AMBIGUOUS_CUISINE_FOODS.has(type))&&!classification.cuisines.length;
  // "Hakka" names a style that Indo-Chinese places share, so the Hakka evidence is enough without a Chinese label.
  const cuisineConfirmed=intent.cuisines.every(cuisine=>classification.cuisines.includes(cuisine)||cuisine==='Chinese'&&intent.regions.includes('hakka'));
  if(!cuisineConfirmed&&!cuisineUnknown||!explicitCuisine.cuisines.every(cuisine=>classification.cuisines.includes(cuisine))||!namedFoodTypes.every(type=>classification.foodTypes.includes(type)))return null;
  const text=sources(restaurant),foundDishes=scan(text,dishDefinitions).map(def=>def.id);
  const foundRegions=[...scan(text,regionDefinitions).map(def=>def.id),...(foundDishes.includes('dim-sum')?['cantonese']:[])];
  if(![...intent.regions,...explicitCuisine.regions].every(region=>foundRegions.includes(region)))return null;
  // A dish nobody has mentioned yet still fits a place of that dish's cuisine that serves that kind of food or is a
  // general restaurant (a Korean restaurant with no specialty likely has bibimbap), unless the place is known for a
  // different dish of the same kind (an udon house is not a ramen answer) or is a specialist in something else.
  let dishGuessed=false;
  for(const dish of dishes){
    if(foundDishes.includes(dish))continue;
    const def=dishById.get(dish);
    const general=!classification.foodTypes.length&&!foundDishes.length&&!SPECIALIST.test([restaurant.name,...listingWords(restaurant)].join(' '));
    if(!def?.foodType||!def.cuisine||NEVER_GUESSED_DISHES.has(dish)||!classification.cuisines.includes(def.cuisine)||!(general||classification.foodTypes.includes(def.foodType))||foundDishes.some(other=>dishById.get(other)?.foodType===def.foodType))return null;
    dishGuessed=true;
  }
  if(input.cuisine&&!explicitCuisine.cuisines.length&&!contains(text,normalize(input.cuisine)))return null;
  if(input.foodType&&!explicitFood.foodTypes.length&&!contains(text,normalize(input.foodType)))return null;
  const name=normalize(restaurant.name);
  if(intent.kind==='name'){
    // A plain-word search matches the name first, then what the listing itself says ("Vegetarian restaurant",
    // "Halal restaurant"), never a stray word in a review.
    const listing=normalize([restaurant.name,...restaurant.cuisines,...listingWords(restaurant),...validatedTags(restaurant,restaurant.features?.dishes??[])].join(' '));
    if(!intent.nameTokens.every(token=>contains(listing,token)))return null;
    return {cuisineConfirmed:true,dishGuessed,nameHit:intent.nameTokens.every(token=>contains(name,token))};
  }
  // Extra words next to a food are part of the search: "Kinton ramen" is Kinton, not every ramen shop.
  if(!intent.nameTokens.every(token=>contains(/^\d+$/.test(token)?name:text,token)))return null;
  return {cuisineConfirmed,dishGuessed,nameHit:false};
}
export function matchRestaurantSearch(restaurant:ClassifiedInput,input:SearchInput):boolean {
  return searchMatch(restaurant,input)!==null;
}

/** Relevance tiers only, never a food-quality score or a Google rating boost. */
export function restaurantSearchRelevance(restaurant:ClassifiedInput,input:SearchInput):number {
  const match=searchMatch(restaurant,input);
  if(!match)return 0;
  const intent=restaurantSearchIntent(input.query??''),explicitFood=restaurantSearchIntent(input.foodType??'');
  if(intent.nameTokens.length&&normalize(input.query??'')===normalize(restaurant.name))return 3;
  const foodTypes=[...intent.foodTypes,...explicitFood.foodTypes],dishes=[...intent.dishes,...explicitFood.dishes];
  if(!foodTypes.length&&!dishes.length)return intent.kind==='name'?match.nameHit?2:1:0;
  // Persisted foodTypes can be derived from reviews. Strip those and features
  // to distinguish an actual listing match from an incidental review mention.
  const listing={id:restaurant.id,name:restaurant.name,cuisines:restaurant.cuisines,listingCategories:restaurant.listingCategories,features:null};
  const classified=classifyRestaurant(listing),listedDishes=scan(sources(listing),dishDefinitions).map(def=>def.id);
  let tier=foodTypes.every(type=>classified.foodTypes.includes(type))&&dishes.every(dish=>listedDishes.includes(dish))?2:1;
  if(!match.cuisineConfirmed)tier-=.5;
  if(match.dishGuessed)tier=Math.min(tier,.5);
  return tier;
}
