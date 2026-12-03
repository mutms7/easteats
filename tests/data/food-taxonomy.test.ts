import {describe,expect,it,vi} from 'vitest';
import type {RestaurantFeatures} from '../../src/lib/contracts.ts';
import {classifyRestaurant,FOOD_TYPES,hasAsianDishEvidence,matchRestaurantSearch,restaurantSearchIntent,restaurantSearchRelevance} from '../../src/lib/food-taxonomy.ts';
import {normalizePlace} from '../../src/server/data/normalize.ts';
import {extractFeatures} from '../../src/server/taste/extraction.ts';

const features=(values:Partial<RestaurantFeatures>={}):RestaurantFeatures=>({foodQuality:null,value:null,service:null,atmosphere:null,cuisines:[],dishes:[],flavors:[],spice:null,fusion:false,reviewCount:1,confidence:.1,evidence:[],updatedAt:'2026-10-28T00:00:00Z',...values});
const restaurant=(name='House Kitchen',cuisines=['Chinese'],extra:Partial<{features:RestaurantFeatures|null;foodTypes:string[];listingCategories:string[]}>={})=>({name,cuisines,features:null,...extra});

describe('separate canonical food and cuisine evidence',()=>{
  it('does not infer noodles or any other food from a cuisine',()=>{
    for(const cuisine of ['Chinese','Korean','Japanese','Vietnamese','Thai','Taiwanese'])expect(classifyRestaurant(restaurant('House Kitchen',[cuisine]))).toEqual({cuisines:[cuisine],foodTypes:[]});
  });
  it('keeps explicit Korean cuisine when the venue serves sushi without inventing Japanese cuisine',()=>{
    expect(classifyRestaurant(restaurant('House Kitchen',['Korean restaurant'],{features:features({dishes:['sushi'],fusion:true})}))).toEqual({cuisines:['Korean','Fusion'],foodTypes:['sushi']});
  });
  it('does not assign the cuisine of a neighboring or compared restaurant from food review prose',()=>{
    const value=restaurant('House Kitchen',['Chinese'],{features:features({evidence:[{id:'r',aspect:'food',text:'Unlike the Thai restaurant next door, these noodles are delicious.',sourceUrl:'https://example.com/r'}]})});
    expect(classifyRestaurant(value)).toEqual({cuisines:['Chinese'],foodTypes:['noodles']});
  });
  it.each([
    ['寿司屋','sushi'],['拉麵館','noodles'],['韓式火鍋','hot-pot'],['饺子馆','dumplings'],['한식 냉면','noodles'],['ร้านอาหาร ผัดไทย','noodles'],['Phở Kitchen','noodles'],['炒飯店','rice'],['烧烤店','bbq']
  ])('recognizes bounded multilingual listing evidence: %s', (name,type)=>{
    expect(classifyRestaurant(restaurant(name,[])).foodTypes).toContain(type);
  });
  it('handles case and plural aliases without partial-word false positives',()=>{
    expect(classifyRestaurant(restaurant('DUMPLINGS and NOODLES',[])).foodTypes).toEqual(expect.arrayContaining(['dumplings','noodles']));
    expect(classifyRestaurant(restaurant('Spice House and Thaisons',[]))).toEqual({cuisines:[],foodTypes:[]});
  });
  it('does not mistake rice noodles for a rice dish or bread for Chinese noodles',()=>{
    expect(classifyRestaurant(restaurant('House Kitchen',[],{features:features({dishes:['rice noodles']})})).foodTypes).toEqual(['noodles']);
    expect(classifyRestaurant(restaurant('面包店',[])).foodTypes).not.toContain('noodles');
  });
  it('uses validated positive food evidence while ignoring service and missing-food claims',()=>{
    const value=restaurant('House Kitchen',['Chinese'],{features:features({dishes:['noodles'],evidence:[{id:'r',aspect:'food',text:'They do not serve noodles. No sushi here.',sourceUrl:'https://example.com/r'},{id:'s',aspect:'service',text:'Noodles next door have faster service.',sourceUrl:'https://example.com/s'}]})});
    expect(classifyRestaurant(value).foodTypes).toEqual([]);expect(hasAsianDishEvidence(value)).toBe(false);
  });
  it('does not turn generic rice, noodles, or dumplings into evidence of an Asian venue',()=>{
    for(const name of ['Rice House','Noodle Bar','Dumpling Kitchen'])expect(hasAsianDishEvidence(restaurant(name,[]))).toBe(false);
    for(const name of ['Pho 99','Udon House','Sushi Cafe','Shabu Shabu'])expect(hasAsianDishEvidence(restaurant(name,[]))).toBe(true);
  });
});

describe('query intent and AND relevance constraints',()=>{
  it('requires Korean AND noodles instead of trusting a sourced result',()=>{
    const rice=restaurant('Seoul Kitchen',['Korean'],{features:features({dishes:['bibimbap']})});
    const chinese=restaurant('Noodle House',['Chinese']);
    const korean=restaurant('Seoul Noodle Kitchen',['Korean']);
    expect(matchRestaurantSearch(rice,{query:'Korean noodles'})).toBe(false);
    expect(matchRestaurantSearch(chinese,{query:'Korean noodles'})).toBe(false);
    expect(matchRestaurantSearch(korean,{query:'Korean noodles'})).toBe(true);
  });
  it('matches generic noodles across subtypes but never substitutes pho or rice for ramen',()=>{
    const ramen=restaurant('House Kitchen',['Japanese'],{listingCategories:['Ramen restaurant']});
    const pho=restaurant('House Kitchen',['Vietnamese'],{features:features({dishes:['pho']})});
    const rice=restaurant('House Kitchen',['Japanese'],{features:features({dishes:['rice bowls']})});
    for(const value of [ramen,pho])expect(matchRestaurantSearch(value,{query:'noodles'})).toBe(true);
    expect(matchRestaurantSearch(ramen,{query:'ramen'})).toBe(true);
    expect(matchRestaurantSearch(pho,{query:'ramen'})).toBe(false);expect(matchRestaurantSearch(rice,{query:'ramen'})).toBe(false);
  });
  it('requires all explicit filter and query facets, including multiple food groups',()=>{
    const noodles=restaurant('Noodle Kitchen',['Japanese'],{features:features({dishes:['gyoza']})});
    expect(matchRestaurantSearch(noodles,{query:'noodles dumplings',cuisine:'Japanese',foodType:'noodles'})).toBe(true);
    expect(matchRestaurantSearch(noodles,{query:'noodles dumplings',cuisine:'Korean'})).toBe(false);
    expect(matchRestaurantSearch(noodles,{query:'noodles',foodType:'rice'})).toBe(false);
  });
  it('keeps specific multiword dishes intact instead of treating part of them as a business name',()=>{
    expect(restaurantSearchIntent('pad thai')).toMatchObject({kind:'food',dishes:['pad-thai'],nameTokens:[]});
    expect(matchRestaurantSearch(restaurant('House Kitchen',['Thai'],{features:features({dishes:['pad thai']})}),{query:'pad thai'})).toBe(true);
  });
  it('corrects one bounded food/cuisine typo or adjacent swap only in the query',()=>{
    const value=restaurant('Seoul Noodle Kitchen',['Korean']);
    expect(matchRestaurantSearch(value,{query:'koren noodels'})).toBe(true);
    expect(matchRestaurantSearch(restaurant('Susi House',[]),{query:'sushi'})).toBe(false);
    expect(matchRestaurantSearch(value,{query:'kozzan nozxxxx'})).toBe(false);
  });
  it('handles name searches and mixed name/dish intent without requiring the whole query phrase',()=>{
    const value=restaurant('Kinton Ramen',['Japanese']);
    expect(restaurantSearchIntent('Kinton ramen')).toMatchObject({kind:'mixed',nameTokens:['kinton'],dishes:['ramen']});
    expect(matchRestaurantSearch(value,{query:'Kinton ramen'})).toBe(true);
    expect(matchRestaurantSearch(restaurant('Other Ramen',['Japanese']),{query:'Kinton ramen'})).toBe(false);
    expect(matchRestaurantSearch(restaurant('Pho 99',['Vietnamese']),{query:'Pho99'})).toBe(true);
  });
  it('matches food modifiers in positive dish evidence while keeping numeric brand tokens in the name',()=>{
    const beef=restaurant('Little Bowl',['Chinese'],{features:features({dishes:['beef noodles']})});
    const chicken=restaurant('Little Bowl',['Chinese'],{features:features({dishes:['chicken rice']})});
    expect(matchRestaurantSearch(beef,{query:'beef noodles'})).toBe(true);
    expect(matchRestaurantSearch(chicken,{query:'chicken rice'})).toBe(true);
    expect(matchRestaurantSearch(chicken,{query:'beef noodles'})).toBe(false);
    expect(matchRestaurantSearch(restaurant('Pho House',['Vietnamese'],{features:features({dishes:['pho 99']})}),{query:'Pho99'})).toBe(false);
    const negative=restaurant('Little Bowl',['Chinese'],{features:features({evidence:[{id:'r',aspect:'food',text:'No beef noodles here. The chicken rice is delicious.',sourceUrl:'https://example.com/r'}]})});
    expect(matchRestaurantSearch(negative,{query:'beef noodles'})).toBe(false);
  });
});

describe('scraper and extraction persistence',()=>{
  it('persists source categories, food types and Vietnamese/Thai cuisines with no inferred cuisine',()=>{
    const value=normalizePlace({placeId:'id',title:'House Kitchen',location:{lat:43,lng:-80},categories:['Vietnamese restaurant','Thai restaurant','Noodle shop','Ramen restaurant']})!.restaurant;
    expect(value.cuisines).toEqual(['Vietnamese','Thai']);expect(value.foodTypes).toEqual(['noodles']);expect(value.listingCategories).toContain('Ramen restaurant');
    expect(matchRestaurantSearch(value,{query:'ramen'})).toBe(true);
    expect(classifyRestaurant({...value,foodTypes:undefined}).foodTypes).toEqual(['noodles']);
    expect(FOOD_TYPES.map(type=>type.id)).not.toContain('ramen');
  });
  it('derives persisted food types from validated extraction and drops literal negative tags',async()=>{
    const text='They do not serve noodles. The sushi is excellent.';
    const output={observations:[],cuisines:[],dishes:[{reviewId:'r',quote:'They do not serve noodles.',value:'noodles'},{reviewId:'r',quote:'The sushi is excellent.',value:'sushi'}],flavors:[],spice:[],fusion:[]};
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(Response.json({stop_reason:'end_turn',content:[{type:'text',text:JSON.stringify(output)}],usage:{input_tokens:100,output_tokens:100}}));
    const result=await extractFeatures([{id:'r',text,sourceUrl:'https://example.com/r',stars:4,publishedAt:null}],{apiKey:'test-only',fetch:fetcher});
    expect(result.dishes).toEqual(['sushi']);expect(result.foodTypes).toEqual(['sushi']);expect(result.cuisines).toEqual([]);
  });
});

describe('search relevance tiers',()=>{
  it('prefers source-listed noodles to an incidental review mention without treating stored review tags as listing evidence',()=>{
    const named=restaurant('Noodle Dynasty',['Chinese']);
    const category=restaurant('Little Bowl',['Chinese'],{listingCategories:['Noodle shop']});
    const review=restaurant('Little Bowl',['Chinese'],{foodTypes:['noodles'],features:features({dishes:['noodles']})});
    expect(restaurantSearchRelevance(named,{query:'noodles'})).toBe(2);
    expect(restaurantSearchRelevance(category,{foodType:'noodles'})).toBe(2);
    expect(restaurantSearchRelevance(review,{query:'noodles'})).toBe(1);
  });
  it('requires the specific subtype in the listing before prioritizing it as a listed ramen match',()=>{
    const value=restaurant('Noodle Kitchen',['Japanese'],{features:features({dishes:['ramen']})});
    expect(restaurantSearchRelevance(value,{query:'ramen'})).toBe(1);
    expect(restaurantSearchRelevance({...value,listingCategories:['Ramen restaurant']},{query:'ramen'})).toBe(2);
  });
  it('prioritizes exact brand names while leaving cuisine-only and browse searches neutral',()=>{
    expect(restaurantSearchRelevance(restaurant('Pho99',['Vietnamese']),{query:'Pho 99'})).toBe(3);
    expect(restaurantSearchRelevance(restaurant('Pho99 Kitchen',['Vietnamese']),{query:'Pho99'})).toBe(2);
    expect(restaurantSearchRelevance(restaurant('Noodle Kitchen',['Chinese']),{query:'Chinese'})).toBe(0);
    expect(restaurantSearchRelevance(restaurant('Noodle Kitchen',['Chinese']),{query:'',cuisine:'Chinese'})).toBe(0);
    expect(restaurantSearchRelevance(restaurant('Noodle Kitchen',['Chinese']),{})).toBe(0);
  });
});

// From a real Waterloo search for "chinese hot pot near me" that showed nothing: the open hot pot places had no
// cuisine on their listings, so they failed the East Asian check and the "Chinese" requirement.
describe('hot pot listings without a cuisine',()=>{
  const souper=restaurant('Souper Hot Pot (Waterloo)',[],{listingCategories:['Hot pot restaurant']});
  const qingShu=restaurant('青蔬麻辣烫 Qing Shu Hot Pot (Malatang)',[],{listingCategories:['Restaurant']});
  const ramen=restaurant('Ramen Place',['Japanese'],{listingCategories:['Ramen restaurant']});
  it('counts hot pot and malatang as East Asian food evidence',()=>{
    expect(hasAsianDishEvidence(souper)).toBe(true);
    expect(hasAsianDishEvidence(restaurant('Mala Corner',[],{listingCategories:['Restaurant']}))).toBe(false);
    expect(classifyRestaurant(restaurant('Lucky 麻辣烫',[])).foodTypes).toContain('hot-pot');
  });
  it('matches a cuisine plus food search when the listing names no cuisine, ranked below confirmed ones',()=>{
    const query={query:'chinese hot pot near me'};
    expect(matchRestaurantSearch(souper,query)).toBe(true);
    expect(matchRestaurantSearch(qingShu,query)).toBe(true);
    const confirmed=restaurant('Dagu Hot Pot',['Chinese'],{listingCategories:['Hot pot restaurant']});
    expect(restaurantSearchRelevance(confirmed,query)).toBeGreaterThan(restaurantSearchRelevance(souper,query));
  });
  it('still leaves out a different cuisine, cuisine-only searches and the explicit cuisine filter',()=>{
    expect(matchRestaurantSearch(restaurant('Seoul Hot Pot',['Korean'],{listingCategories:['Hot pot restaurant']}),{query:'chinese hot pot'})).toBe(false);
    expect(matchRestaurantSearch(souper,{query:'chinese'})).toBe(false);
    expect(matchRestaurantSearch(souper,{query:'hot pot',cuisine:'Chinese'})).toBe(false);
    expect(matchRestaurantSearch(ramen,{query:'chinese hot pot'})).toBe(false);
  });
});


describe('search coverage across cuisines, regions and dishes',()=>{
  it('gives a dish-named listing its cuisine, so a cuisine search finds it',()=>{
    expect(classifyRestaurant(restaurant('Pho 99',[],{listingCategories:['Pho restaurant']})).cuisines).toContain('Vietnamese');
    expect(matchRestaurantSearch(restaurant('Banh Mi Saigon',[],{listingCategories:['Sandwich shop']}),{query:'vietnamese'})).toBe(true);
    // A listing that already names a cuisine keeps it: a Lanzhou noodle house with a "Ramen restaurant" tag stays Chinese.
    expect(classifyRestaurant(restaurant('Lanzhou Noodle',[],{listingCategories:['Chinese restaurant','Ramen restaurant']})).cuisines).toEqual(['Chinese']);
  });
  it('reads Korean and Japanese script in a name, but not Han characters alone',()=>{
    expect(classifyRestaurant(restaurant('서울 Kitchen',[])).cuisines).toEqual(['Korean']);
    expect(classifyRestaurant(restaurant('とんかつ House',[])).cuisines).toContain('Japanese');
    expect(classifyRestaurant(restaurant('港麗 Take Eat Easy',[])).cuisines).toEqual([]);
  });
  it('needs regional evidence for a regional search instead of listing every Chinese place',()=>{
    const sichuan=restaurant('Chengdu Style',['Chinese']),plain=restaurant('Great China',['Chinese']);
    expect(matchRestaurantSearch(sichuan,{query:'sichuan'})).toBe(true);
    expect(matchRestaurantSearch(plain,{query:'sichuan'})).toBe(false);
    expect(matchRestaurantSearch(restaurant('Golden Dynasty',['Chinese'],{listingCategories:['Dim sum restaurant']}),{query:'cantonese'})).toBe(true);
    expect(matchRestaurantSearch(restaurant('Hooland Cafe 好来冰室',[]),{query:'hong kong cafe'})).toBe(true);
  });
  it('finds Korean chicken shops for fried chicken and keeps generic grills out of Korean BBQ',()=>{
    const chicken=restaurant('Chicken Plus',['Korean']);
    expect(matchRestaurantSearch(chicken,{query:'korean fried chicken'})).toBe(true);
    expect(matchRestaurantSearch(chicken,{query:'fried chicken'})).toBe(true);
    expect(matchRestaurantSearch(restaurant('Bourbon St. Grill',[],{listingCategories:['Asian restaurant']}),{query:'korean bbq'})).toBe(false);
    expect(matchRestaurantSearch(restaurant('Daldongnae Korean BBQ',['Korean']),{query:'korean bbq'})).toBe(true);
  });
  it('guesses a dish at general restaurants of its cuisine, ranked last, but never at specialists or other cuisines',()=>{
    const general=restaurant('Hongdae Korean Restaurant',['Korean'],{listingCategories:['Korean restaurant']});
    const named=restaurant('Bibim House',['Korean'],{listingCategories:['Korean restaurant'],features:features({dishes:['bibimbap'],evidence:[{id:'r',aspect:'food',text:'The bibimbap was great.',sourceUrl:'https://example.com/r'}]})});
    expect(matchRestaurantSearch(general,{query:'bibimbap'})).toBe(true);
    expect(restaurantSearchRelevance(named,{query:'bibimbap'})).toBeGreaterThan(restaurantSearchRelevance(general,{query:'bibimbap'}));
    expect(matchRestaurantSearch(restaurant('Bingsu Cafe',['Korean'],{listingCategories:['Dessert restaurant']}),{query:'bibimbap'})).toBe(false);
    expect(matchRestaurantSearch(restaurant('Chungchun Rice Hotdog',['Korean'],{listingCategories:['Fast food restaurant']}),{query:'kimbap'})).toBe(false);
    expect(matchRestaurantSearch(restaurant('Sanukiya',['Japanese'],{listingCategories:['Udon noodle restaurant']}),{query:'ramen'})).toBe(false);
    expect(matchRestaurantSearch(restaurant('Kinton Ramen',['Japanese']),{query:'pho'})).toBe(false);
    expect(matchRestaurantSearch(restaurant('Panda Express',['Chinese'],{listingCategories:['Chinese restaurant'],features:features({dishes:['chow mein'],evidence:[{id:'r',aspect:'food',text:'Good chow mein.',sourceUrl:'https://example.com/r'}]})}),{query:'hand pulled noodles'})).toBe(false);
    expect(matchRestaurantSearch(restaurant('Song’s Lamian',['Chinese']),{query:'hand pulled noodles'})).toBe(true);
  });
  it('does not count rice hot dogs, rice cakes or rice noodles as rice dishes, even for places saved before',()=>{
    expect(classifyRestaurant(restaurant('Chungchun Rice Hotdog',['Korean'],{foodTypes:['rice']})).foodTypes).not.toContain('rice');
    expect(classifyRestaurant(restaurant('Yunshang Rice Noodle',['Chinese'])).foodTypes).toEqual(['noodles']);
  });
  it('treats noodle soup as noodles and plain words as listing words, not review chatter',()=>{
    expect(matchRestaurantSearch(restaurant('Pho Capital',[],{listingCategories:['Pho restaurant']}),{query:'noodle soup'})).toBe(true);
    expect(matchRestaurantSearch(restaurant('Noodlebox',['Asian fusion restaurant'],{listingCategories:['Vegetarian restaurant']}),{query:'vegetarian'})).toBe(true);
    expect(matchRestaurantSearch(restaurant('Great China',['Chinese'],{features:features({evidence:[{id:'r',aspect:'food',text:'Not great for vegetarian friends.',sourceUrl:'https://example.com/r'}]})}),{query:'vegetarian'})).toBe(false);
  });
});

describe('Indo-Chinese places and self-described cuisines',()=>{
  const withId=(id:string,name:string,cuisines:string[],listingCategories:string[])=>({...restaurant(name,cuisines,{listingCategories}),id});
  it('leaves Indo-Chinese places out of a Chinese search but keeps them for Hakka',()=>{
    const masala=restaurant('Masala Tandoor – Indian Grill and Bar',['Chinese'],{listingCategories:['Indian restaurant','Chinese restaurant','Hakka restaurant']});
    const indo=restaurant('Indo Hakka Corner',['Chinese'],{listingCategories:['Restaurant']});
    const swagat=withId('ChIJRYaqegb3K4gRZl49Hdqi7gI','Swagat Hakka Street',['Chinese','Fusion'],['Asian fusion restaurant']);
    for(const place of [masala,indo,swagat]){
      expect(matchRestaurantSearch(place,{query:'chinese'})).toBe(false);
      expect(matchRestaurantSearch(place,{query:'',cuisine:'Chinese'})).toBe(false);
      expect(matchRestaurantSearch(place,{query:'hakka'})).toBe(true);
    }
    expect(matchRestaurantSearch(restaurant('Great China',['Chinese'],{listingCategories:['Chinese restaurant']}),{query:'chinese'})).toBe(true);
  });
  it('uses a restaurant’s own words where Google gives no cuisine',()=>{
    const kingPot=withId('ChIJLUfFCgDzK4gREbfxBLuShLw','King Pot',[],['Restaurant']);
    expect(hasAsianDishEvidence(kingPot)).toBe(true);
    expect(matchRestaurantSearch(kingPot,{query:'hot pot'})).toBe(true);
    expect(matchRestaurantSearch(kingPot,{query:'chinese hot pot'})).toBe(true);
    const kaokao=withId('ChIJwbTHKkp9hYAR18ekgDc5p9U','KAOKAO Grill',[],[]);
    expect(classifyRestaurant(kaokao).cuisines).toContain('Chinese');
    expect(matchRestaurantSearch(kaokao,{query:'chinese bbq'})).toBe(true);
    // The same name without that place's id gets nothing extra.
    expect(hasAsianDishEvidence(restaurant('King Pot',[],{listingCategories:['Restaurant']}))).toBe(false);
  });
});
