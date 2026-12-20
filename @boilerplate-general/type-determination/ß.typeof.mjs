// @DOC Returns type name string from Object.prototype
export default function type(i) {
    //const type = Object.prototype.toString.call(i);
    return {}.toString
        .call(i)
        .match(/\s([a-zA-Z]+)/)[1]

}