import { expect, it } from "vitest";
import { checkPlannerFixture } from "../src/index.js";
it("checks read and write fixtures against reviewed bounds",()=>{
  const schema={type:"object",required:["label"],properties:{label:{type:"string"}},additionalProperties:false};
  const d={collections:["notes"],allow:["get"],inputSchema:schema,outputSchema:schema};
  const input={label:"example"};
  checkPlannerFixture(d,input,{reads:[{op:"get",collection:"notes",id:"fixture"}]});
  expect(()=>checkPlannerFixture(d,input,{changes:[],output:{}})).toThrow();
  expect(()=>checkPlannerFixture(d,input,{changes:[{op:"create",collection:"notes",data:input}],output:input})).toThrow();
});
