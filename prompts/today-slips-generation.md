### **Refined Prompt**

The `/en/slips?source=goalhint` page should display automatically generated Goal Hint slips across the following total odds bands:

- 2–5
- 5–10
- 10–20
- 20–50
- Above 50

However, slips do not appear to be generated or published correctly.

**Phase 1: Review and confirmation**

Before making any changes:

1. Review the existing slip generation logic, rules, constraints, optimisation priorities and automated scheduling mechanisms.
2. Investigate why slips are not being generated or published correctly across the odds bands.
3. Explain the existing slip generation rules, including how matches are selected, probabilities are calculated, odds bands are handled and slips are scheduled for publication.
4. Identify any inconsistencies, limitations or potential improvements.

Present your findings for my review and approval. **Do not modify the existing logic or proceed with implementation until I confirm.**

**Phase 2: Implementation after approval**

- Resolve the identified issues while preserving all approved slip generation rules and constraints.
- Ensure today's eligible slips are generated, published and displayed under their respective odds bands.
- Treat each odds band independently during slip generation and optimisation. Failure to generate slips in one band must not affect the others.
- Ensure automatic generation and publication work reliably for upcoming days.
- Reuse existing generation logic, services and components wherever possible, avoiding duplication.
- Prevent duplicate slips and exclude ineligible matches.
- Verify the entire workflow, from automatic generation and database persistence to publication and rendering on the page.