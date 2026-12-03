import {it,expect} from 'vitest';
import {isEastAsianRestaurant,isAsianFusionRestaurant} from '@/lib/eligibility';
import {demoRestaurants} from '@/server/demo';
it('requires East Asian evidence rather than assuming every search hit qualifies',()=>{const r=demoRestaurants[0];expect(isEastAsianRestaurant(r)).toBe(true);expect(isEastAsianRestaurant({...r,cuisines:['Indian restaurant'],features:null})).toBe(false);expect(isEastAsianRestaurant({...r,cuisines:['Fusion'],features:{...r.features!,cuisines:['Japanese']}})).toBe(true);});
it('shows sourced Asian fusion and Vietnamese places before model enrichment',()=>{const r=demoRestaurants[0];expect(isEastAsianRestaurant({...r,cuisines:['Vietnamese restaurant'],features:null})).toBe(true);expect(isAsianFusionRestaurant({...r,cuisines:['Asian fusion restaurant'],features:null})).toBe(true);expect(isEastAsianRestaurant({...r,cuisines:['Italian restaurant'],features:null})).toBe(false);});
it('accepts specific Asian dish evidence while generic noodle or rice names need cuisine evidence',()=>{
 const r={...demoRestaurants[0],cuisines:[],features:null};
 expect(isEastAsianRestaurant({...r,name:'House Kitchen',listingCategories:['Ramen restaurant']})).toBe(true);
 expect(isEastAsianRestaurant({...r,name:'Pho 99'})).toBe(true);
 expect(isEastAsianRestaurant({...r,name:'Noodle Bar',listingCategories:['Italian restaurant']})).toBe(false);
 expect(isEastAsianRestaurant({...r,name:'Rice Kitchen'})).toBe(false);
});
it('leaves out gyms and stores even when a cuisine word is in their category, and keeps places named in East Asian script',()=>{
 const r={...demoRestaurants[0],cuisines:[],features:null};
 expect(isEastAsianRestaurant({...r,name:'Waterloo Muay Thai',cuisines:['Thai'],listingCategories:['Muay Thai boxing gym']})).toBe(false);
 expect(isEastAsianRestaurant({...r,name:'Hooland Cafe & Bistro好来冰室',listingCategories:['Restaurant']})).toBe(true);
 expect(isEastAsianRestaurant({...r,name:'Banh Mi Saigon Waterloo',listingCategories:['Sandwich shop']})).toBe(true);
 expect(isEastAsianRestaurant({...r,name:'Gourmet Sandwiches',listingCategories:['Sandwich shop']})).toBe(false);
});
