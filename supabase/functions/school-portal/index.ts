import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors = {"Access-Control-Allow-Origin":"https://willrantz.github.io","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const reply=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers:cors});
const OWNER_ID="6e1b7b0f-b546-47a6-a9fe-e5e136155668"; // admin.account
const DEMO_SCHOOL_ID="8b3ee72e-e614-4d85-aa77-04caf40ee098";
Deno.serve(async(req:Request)=>{
 try {
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply(405,{error:"Method not allowed."});
 const url=Deno.env.get("SUPABASE_URL");
 const pub=Deno.env.get("LOGIN_PUBLIC_KEY")??Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")??Deno.env.get("SUPABASE_ANON_KEY");
 const secret=Deno.env.get("LOGIN_SECRET_KEY")??Deno.env.get("SUPABASE_SECRET_KEYS")??Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!pub||!secret)return reply(500,{error:"Portal service is not configured."});
 const admin=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
 let body:Record<string,unknown>;try{body=await req.json()}catch{return reply(400,{error:"Invalid request."})}
 const action=String(body.action||"");
 if(action==="schools"){
  const {data,error}=await admin.from("schools").select("id,name,theme").order("name");
  if(error)return reply(500,{error:"Schools could not be loaded."});
  return reply(200,{schools:data||[]});
 }
 if(action==="apply"){
  const applicant=String(body.applicant_name||"").trim(),email=String(body.contact_email||"").trim().toLowerCase(),school=String(body.school_name||"").trim(),username=String(body.username||"").trim().toLowerCase(),message=String(body.message||"").trim();
  const primary=String(body.primary||"#2563eb"),accent=String(body.accent||"#0f172a");
  if(applicant.length<2||applicant.length>120||!/^\S+@\S+\.\S+$/.test(email)||school.length<2||school.length>100||!/^[a-z0-9._-]{3,40}$/.test(username)||message.length>1500||!/^#[0-9a-fA-F]{6}$/.test(primary)||!/^#[0-9a-fA-F]{6}$/.test(accent))return reply(400,{error:"Please check your details, username and colour choices."});
  const {data:existing}=await admin.from("schools").select("id").ilike("name",school).maybeSingle();
  if(existing)return reply(409,{error:"A school with that name already exists."});
  const qualifiedUsername=username+"@"+school.toLowerCase().replace(/[^a-z0-9]/g,"");
  const {data:usedUsername}=await admin.from("login_usernames").select("username").eq("username",qualifiedUsername).maybeSingle();
  if(usedUsername)return reply(409,{error:"That username is already in use. Please choose another."});
  const {data:pending}=await admin.from("school_applications").select("id").eq("status","pending").ilike("school_name",school).maybeSingle();
  if(pending)return reply(409,{error:"An application for that school name is already awaiting review."});
  const {data,error}=await admin.from("school_applications").insert({applicant_name:applicant,contact_email:email,school_name:school,username,theme:{primary,accent,background:"#ffffff"},message}).select("id").single();
  if(error){console.error(error);return reply(500,{error:"Your application could not be submitted. Please try again."})}
  return reply(201,{ok:true,application_id:data.id,message:"Application submitted. The MIS team will review it."});
 }
 if(action==="demo-request"){
  const name=String(body.applicant_name||"").trim(),email=String(body.contact_email||"").trim().toLowerCase(),school=String(body.school_name||"").trim(),username=String(body.requested_username||"").trim(),message=String(body.message||"").trim();
  if(name.length<2||name.length>120||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||school.length<2||school.length>120||!/^[a-zA-Z0-9._-]{3,40}$/.test(username)||message.length>1000)return reply(400,{error:"Please check your name, email, school and requested username."});
  const {data:pending}=await admin.from("demo_access_requests").select("id").eq("status","pending").eq("contact_email",email).maybeSingle();
  if(pending)return reply(409,{error:"You already have a demo request awaiting review. Use its reference number to check the status."});
  const {data,error}=await admin.from("demo_access_requests").insert({applicant_name:name,contact_email:email,school_name:school,requested_username:username,message}).select("id").single();
  if(error){console.error(error);return reply(500,{error:"Your demo request could not be submitted. Please try again."});}
  return reply(201,{ok:true,request_id:data.id,message:"Demo request submitted for review."});
 }
 if(action==="demo-status"){
  const id=String(body.request_id||"").trim(),email=String(body.contact_email||"").trim().toLowerCase();
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return reply(400,{error:"Enter a valid request reference and contact email."});
  const {data,error}=await admin.from("demo_access_requests").select("status").eq("id",id).eq("contact_email",email).maybeSingle();
  if(error||!data)return reply(404,{error:"No request matched that reference and email address."});
  if(data.status==="approved")return reply(200,{status:"approved",demo_username:"demo.account@demoschool",demo_password:"DemoAccountLock"});
  return reply(200,{status:data.status});
 }
 const token=req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
 if(!token)return reply(401,{error:"Sign in with the platform administrator account first."});
 const auth=createClient(url,pub,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:userData,error:userError}=await auth.auth.getUser(token);
 if(userError||userData.user?.id!==OWNER_ID)return reply(403,{error:"Only the platform administrator can review school applications."});
 if(action==="demo-school-access"){
  const {data:school,error}=await admin.from("schools").select("id,name,is_locked").eq("id",DEMO_SCHOOL_ID).maybeSingle();
  if(error||!school)return reply(500,{error:"Demo school access status could not be loaded."});
  if(typeof body.locked==="boolean"){
   const {data:updated,error:updateError}=await admin.from("schools").update({is_locked:body.locked}).eq("id",DEMO_SCHOOL_ID).select("id,name,is_locked").single();
   if(updateError||!updated)return reply(500,{error:"Demo school access could not be changed."});
   return reply(200,{ok:true,school:updated,message:body.locked?"Demo School has been locked.":"Demo School has been unlocked."});
  }
  return reply(200,{school});
 }
 if(action==="demo-list"){
  const {data,error}=await admin.from("demo_access_requests").select("id,applicant_name,contact_email,school_name,requested_username,message,status,created_at").order("created_at",{ascending:false});
  if(error)return reply(500,{error:"Demo requests could not be loaded."});
  return reply(200,{requests:data||[]});
 }
 if(action==="demo-approve"||action==="demo-reject"){
  const requestId=String(body.request_id||"");
  if(!requestId)return reply(400,{error:"Demo request reference is missing."});
  const nextStatus=action==="demo-approve"?"approved":"rejected";
  const {data,error}=await admin.from("demo_access_requests").update({status:nextStatus,reviewed_at:new Date().toISOString(),reviewed_by:userData.user.id}).eq("id",requestId).eq("status","pending").select("id").maybeSingle();
  if(error)return reply(500,{error:"The demo request could not be updated."});
  if(!data)return reply(404,{error:"That pending demo request could not be found."});
  return reply(200,{ok:true,status:nextStatus,message:nextStatus==="approved"?"Demo request accepted.":"Demo request rejected."});
 }
 if(action==="list"){
  const {data,error}=await admin.from("school_applications").select("id,applicant_name,contact_email,school_name,username,theme,message,status,created_at").order("created_at",{ascending:false});
  if(error)return reply(500,{error:"Applications could not be loaded."});
  return reply(200,{applications:data||[]});
 }
 const id=String(body.application_id||"");
 if(!id)return reply(400,{error:"Application ID is missing."});
 const {data:application,error:appError}=await admin.from("school_applications").select("*").eq("id",id).eq("status","pending").maybeSingle();
 if(appError||!application)return reply(404,{error:"That pending application could not be found."});
 if(action==="deny"){
  const {error}=await admin.from("school_applications").update({status:"denied",reviewed_at:new Date().toISOString(),reviewed_by:userData.user.id}).eq("id",id).eq("status","pending");
  if(error)return reply(500,{error:"The application could not be denied."});
  return reply(200,{ok:true,message:"Application denied."});
 }
 if(action!=="approve")return reply(400,{error:"Unknown portal action."});
 const {data:school,error:schoolError}=await admin.from("schools").insert({name:application.school_name,theme:application.theme}).select("id").single();
 if(schoolError||!school){console.error(schoolError);return reply(500,{error:"The new school could not be created."})}
 const {data:invited,error:inviteError}=await admin.auth.admin.inviteUserByEmail(application.contact_email,{data:{full_name:application.applicant_name,username:application.username+"@"+application.school_name.toLowerCase().replace(/[^a-z0-9]/g,""),school_name:application.school_name}});
 if(inviteError||!invited.user){await admin.from("schools").delete().eq("id",school.id);console.error(inviteError);return reply(400,{error:"The account invitation could not be sent. Check that this email has not already been used."})}
 const uid=invited.user.id;
 const {error:mapError}=await admin.from("login_usernames").insert({username:application.username+"@"+application.school_name.toLowerCase().replace(/[^a-z0-9]/g,""),user_id:uid});
 if(mapError){await admin.auth.admin.deleteUser(uid);await admin.from("schools").delete().eq("id",school.id);return reply(409,{error:"That username is already in use. Ask the applicant to choose another username."})}
 const {error:memberError}=await admin.from("school_members").insert({school_id:school.id,user_id:uid,role:"admin"});
 if(memberError){await admin.from("login_usernames").delete().eq("user_id",uid);await admin.auth.admin.deleteUser(uid);await admin.from("schools").delete().eq("id",school.id);return reply(500,{error:"The school administrator membership could not be created."})}
 const {error:dataError}=await admin.from("school_shared_data").insert({school_id:school.id,data:{students:[],entries:[],classes:[],years:[],teachingGroups:[],timetableCache:{},alerts:[],notices:[],messages:[],detentions:[]}});
 if(dataError){await admin.from("school_members").delete().eq("school_id",school.id);await admin.from("login_usernames").delete().eq("user_id",uid);await admin.auth.admin.deleteUser(uid);await admin.from("schools").delete().eq("id",school.id);return reply(500,{error:"The blank school data space could not be created."})}
 const {error:updateError}=await admin.from("school_applications").update({status:"approved",reviewed_at:new Date().toISOString(),reviewed_by:userData.user.id,created_school_id:school.id}).eq("id",id).eq("status","pending");
 if(updateError){console.error(updateError);return reply(500,{error:"School created, but the application status could not be updated. Contact support before retrying."})}
 return reply(200,{ok:true,school_id:school.id,username:application.username+"@"+application.school_name.toLowerCase().replace(/[^a-z0-9]/g,""),email:application.contact_email,message:"School created with no pupils or demo records. An invitation email has been sent so the new administrator can set their password."});
 } catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error("school-portal unhandled error:", message, err instanceof Error ? err.stack : "");
  return reply(500,{error:"Portal internal error: "+message});
 }
});