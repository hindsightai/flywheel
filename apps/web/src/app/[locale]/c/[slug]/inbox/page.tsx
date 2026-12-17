import { setRequestLocale } from "next-intl/server";
import { MailboxPage } from "@/components/inbox/mailbox-page";
export default async function Page({params}:{params:Promise<{locale:string}>}){
  setRequestLocale((await params).locale);
  return <MailboxPage/>;
}
