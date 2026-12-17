import { redirect } from "@/i18n/navigation";
export default async function Page({params}:{params:Promise<{locale:string;slug:string;teamSlug:string}>}){
 const {locale,slug,teamSlug}=await params;redirect({locale,href:`/c/${slug}/inbox?team=${encodeURIComponent(teamSlug)}`});
}
