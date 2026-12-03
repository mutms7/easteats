import {session} from '@/server/session';
import {authProviders,demoEnabled} from '@/server/config';
import {demoState} from '@/server/demo';
import {endpoint,json} from '@/server/http';
import {tasteInputSchema} from '@/lib/contracts';
import {provisionalTasteProfile} from '@/server/taste';
import {readHomeAddress} from '@/server/location-preferences';
import {accountDetails} from '@/server/account';
import {adoptGuest} from '@/server/guest';
export const GET=endpoint(async()=>{
  const s=await session(); let profile=null,answers=null;
  const guest=Boolean(s.user&&'is_anonymous' in s.user&&s.user.is_anonymous);
  // A full account that a guest just signed in to picks up the guest's tastes, lists and likes first.
  let adoption:'none'|'adopted'|'failed'='none';
  if(s.user&&s.client&&!s.demo&&!guest){try{adoption=(await adoptGuest(s.user.id)).status;}catch{adoption='failed';}}
  // Guests still see sign-up options, so they get the provider list too.
  const providers=s.user&&!guest?null:await authProviders();
  if(s.demo){profile=demoState.profile;answers=demoState.answers;}
  else if(s.user&&s.client){const {data,error}=await s.client.from('taste_profiles').select('profile,answers').eq('user_id',s.user.id).maybeSingle();if(error) throw error;profile=data?.profile??null;answers=data?.answers??null;}
  const homeAddress=s.demo?demoState.homeAddress??null:s.user&&s.client?await readHomeAddress(s.client,s.user.id):null;
  const valid=tasteInputSchema.safeParse(answers);
  const pending=!!answers&&typeof answers==='object'&&'_pending' in answers&&answers._pending===true;
  const personalized=!!profile&&!s.demo&&!pending;
  if(!profile&&valid.success)profile=provisionalTasteProfile(valid.data.goal);
  return json({user:s.user?accountDetails(s.user):null,configured:s.user?true:Boolean(providers?.google||providers?.email||providers?.guest),providers:providers??undefined,demo:demoEnabled(),profile,answers:valid.success?valid.data:null,homeAddress,dataMode:s.demo?'demo':'live',personalized,tutorialCompleted:s.demo||!!(s.user&&'user_metadata' in s.user&&s.user.user_metadata?.east_eats_tutorial_completed===true),warning:adoption==='failed'?'You’re signed in. Your guest list hasn’t moved over yet; we’ll try again the next time you open East Eats.':pending?'Your answers are saved. Your latest taste update hasn’t finished; retry it from Taste.':undefined,...(adoption==='adopted'?{adopted:true}:{})});
});
