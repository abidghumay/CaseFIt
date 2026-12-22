# CaseFit privacy notice

CaseFit is a Jira Cloud app for planning museum exhibitions. This notice describes the data handled by the CaseFit app.

## Data CaseFit uses

- **Atlassian account IDs.** CaseFit uses the signed-in user’s account ID to check roles and record who saved a plan revision, verified a requirement, or recorded a review decision.
- **Jira project and issue information.** CaseFit uses Jira identifiers to connect a plan to its installation issue and checks the signed-in user’s Jira permissions before returning or changing the plan.
- **Exhibition records.** CaseFit stores data entered by users, including layout and inventory details, requirements, evidence references, modeled results, and review history. When a reviewer publishes a decision, CaseFit writes a short decision record to the linked Jira issue. Optional Confluence features check access to linked pages and track their versions under the signed-in user’s permissions.

## Storage and retention

CaseFit stores app records in Atlassian Forge hosted storage for the installation. Saved revisions and review history can persist across sessions. CaseFit does not implement automatic deletion of these records. The deployed app’s manifest does not declare external data egress.

## Questions about your data

Start at [CaseFit support](https://github.com/abidghumay/CaseFIt/issues). This issue tracker is public. For a privacy request, ask for a private contact channel before sharing account IDs, Jira issue details, or exhibition records.
