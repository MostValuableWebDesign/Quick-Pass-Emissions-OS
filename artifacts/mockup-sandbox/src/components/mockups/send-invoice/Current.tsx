import "./_group.css";
import {InvoiceEmailComposer} from "./_Composer";
export function Current(){ return <div className="send-preview"><InvoiceEmailComposer invoiceId="preview" invoice={{number:"QP-2026-0002",dealershipName:"Conyers Nissan",dueDate:"2026-12-11",serviceDates:["2026-11-25"],remainingCents:6000}} contacts={[{name:"Accounts payable",email:"billing@example.com",purpose:"Billing"}]} sender={{name:"Quick Pass Emissions",email:"qpemissions@gmail.com"}} eligible isDraft issueDate="2026-11-26" minIssueDate="2026-11-25" maxIssueDate="2026-11-26" /></div>;}
