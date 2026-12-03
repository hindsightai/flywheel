import { setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
export default async function Page({params}:{params:Promise<{locale:string;slug:string}>}){
  const {locale,slug}=await params;setRequestLocale(locale);
  redirect({href:`/c/${slug}/inbox`,locale});
}
