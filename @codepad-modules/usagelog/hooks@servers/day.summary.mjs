// @DOC Daily timer hook to generate usage summary report for the previous day
export default async function(date) {
  this.run.summary({ date });
}