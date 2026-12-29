// Every renderer request uses the same sequence, including requests with no active model.
let ticket = 1;
export const nextTicket = () => ticket++;
