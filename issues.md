registration date -- it can be edit by users

creation date / entry date -- fixed or auto by platform

approval date -set when status update

dis date - set when status update

bank loan based commision rate

default commision rate = 0

commision table

first edit button when it click
    - fields are allowed to edit and button change to save
    - or when we add more records then save button
    - validation no 2 record with same loan type


1. leads status is not updating from outside with autosave. (bug - somtimes changes but somtimes not)
2. make the disbursed date editibale inside lead and check what it picks up by default

4. Remove approved from lead and instead add sanction date with input option and by default it will pick up the time and date when user changed the status to sanctioned
4.1. Give edit disbursed date and sanctioned date option inside edit details in lead. And increase the edit modal width and make everything more visible and clean.
5. logout time is very low - increase it (upto 1-2hrs of inactivity)
6. bug- when adding a lead and take some time it shows a warning msg unauthorized login but when refresh it logged in automatically (if it is logged out it should open with login page)
7. latest disbursed leads at top when filter to status = disbursed (after adding disbursed date changes)
9. *On adding a bank, remove the receivable table (user can set commision rate and add loan type later also)

11. same with channel partner (everything else define later case wise)
12. same with corporates
10. display a modal when adding bank, corporate, channel partner, just like adding leads to maintain the consistency.
13. Inside bank, channel partners, corporates there is a commision table tab, all the different commission tables have their own save edit and delete button. edit should only be possible by clicking edit button not directly.
14. add delete and edit option in loan types
15. somtimes navigate to lead page showing no data found and it fetches data after a refresh
16. default commission rate should be 0 and user will set by own.
17. analyze and find potential bugs that affects the workflow



14. remove the testing account or add a tag
