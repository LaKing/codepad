// @DOC Converts array to object with array items as keys
// NO CONSUMER: nothing in the framework or the applications calls ß.arrayToObjectKeys. It stays published on purpose; drop this line with the first caller.
export default function arrayToObjectKeys(argument_array, default_value = {}) {
    return argument_array.reduce((accumulator, currentValue) => {
        accumulator[currentValue] = default_value;
        return accumulator;
    }, {});
}
