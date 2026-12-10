import AdminPaymentsPage, { metadata as paymentMetadata } from "@/app/(owner)/admin/payments/page";
import {loadPaymentsFixture,loadPaymentsQueueFixture,seed} from "../../../fixture";
seed();
export const dynamic="force-dynamic";
type Props={searchParams:Promise<Record<string,string|string[]|undefined>>};
async function prepare(props:Props){const parameters=await props.searchParams;if(parameters.fixture==="queue")loadPaymentsQueueFixture();else if(parameters.fixture==="review")loadPaymentsFixture();seed();}
export const metadata = paymentMetadata;
export default async function Page(props:Props){
  await prepare(props);return AdminPaymentsPage(props);
}
