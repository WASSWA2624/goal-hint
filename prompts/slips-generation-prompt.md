# **Refine the Slip Generation Algorithm**

Investigate and resolve the issue causing slips to be generated exclusively within the 2–5 odds band despite sufficient eligible matches being available for other odds bands.

Implement the following requirements.

## **1. Odds Band Processing and Slip Uniqueness**

- Process every configured odds band independently.
- Generate as many high-quality, eligible slips as possible without compromising selection standards.
- A match may appear only once within the same odds band but may appear across different odds bands.
- Prevent duplicate slips, including during generation retries or application restarts.
- Maintain independent match allocation and tracking for each odds band.
- Ensure odds band boundaries are unambiguous and consistently applied.

## **2. Generation Schedule**

- Generate and publish daily slips between 00:00 and 02:30.
- Include only matches scheduled to kick off from 03:00 of the current day until, but excluding, 03:00 of the following day.
- Use the application's configured timezone consistently.
- Exclude matches outside the eligible period.

## **3. Progressive Match Grouping**

- Divide the eligible period into consecutive 30-minute windows, starting at 03:00.
- Progressively accumulate eligible matches from each window.
- Evaluate possible match combinations against the target odds band.
- Where insufficient suitable selections exist, extend the search into subsequent windows.
- Generate multiple slips whenever sufficient high-quality combinations exist.
- Remove allocated matches from the available pool for that particular odds band.
- Continue processing until the entire eligible period has been evaluated.
- Avoid prematurely committing to weaker combinations when stronger combinations are available in subsequent windows.
- Prioritize closely adjacent kickoff times without compromising overall slip quality.

## **4. Match Eligibility and Selection Priority**

Every selection must have valid odds and a predicted win probability of at least 75%.

Rank eligible selections using the following criteria, in descending order of priority:

1. Highest predicted win probability.
2. Highest forecast confidence.
3. Highest historical win rate for the corresponding forecast and relevant fixture context, where statistically sufficient data exists.
4. Closest kickoff-time proximity.

Treat the 75% minimum probability as a strict eligibility threshold, not a selection target.

## **5. Probability Consistency**

- Prioritize combinations containing consistently high-probability selections.
- Avoid unnecessary probability disparities, such as combining a 95% selection with a 75% selection when stronger alternatives exist.
- Extend the search into subsequent windows when stronger selections may be available.
- Calculate the combined win probability of each candidate slip before finalizing it.
- Account for statistical dependencies between selections where applicable.
- Do not calculate overall slip probability using the arithmetic average of individual probabilities.

## **6. Slip Optimization Objectives**

Evaluate candidate combinations using the following optimization priorities:

| Priority | Objective                                           |
| -------- | --------------------------------------------------- |
| 1        | Satisfy all mandatory eligibility requirements      |
| 2        | Satisfy the configured odds band                    |
| 3        | Maximize overall slip win probability               |
| 4        | Minimize the number of selections                   |
| 5        | Maintain consistently high individual probabilities |
| 6        | Minimize kickoff-time differences                   |
| 7        | Maximize the number of quality slips generated      |

Evaluate alternative combinations before finalizing match allocations. Avoid greedy selection strategies that prematurely consume stronger matches or prevent better combinations from being generated.

## **7. Validation and Reliability**

- Verify that every configured odds band is processed independently and completely.
- Validate individual odds, combined odds, probabilities, match uniqueness and kickoff times before publication.
- Implement idempotent generation to prevent duplicate publication.
- Log generation results, rejected combinations, errors and reasons why an odds band could not be populated.
- Ensure failure in one odds band does not interrupt processing of other bands.
- Test the algorithm against different match volumes, odds distributions and probability distributions.

## **8. Implementation Constraints**

- Preserve existing functionality, UI, layouts and themes.
- Reuse existing code, utilities and configurations wherever possible.
- Avoid unnecessary architectural changes.
- Maintain computational efficiency and scalability.

**Core principle:** Quality takes precedence over quantity. Generate fewer, higher-probability slips rather than numerous weaker slips merely to populate every odds band. Never relax mandatory eligibility requirements to force slip generation.

**Technical clarification:** I added idempotency, explicit optimization priorities, boundary handling and protection against premature match allocation. The actual cause of the existing odds band issue must be established through code inspection.